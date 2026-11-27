import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { isSkippedPath } from "./changed-definitions.js";
import { NOT_FINDINGS_HEADING_TEXT, NOT_VERIFIED_HEADING_TEXT } from "./report-shape.js";

const run = promisify(execFile);

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

export const MAX_FLOW_ENTRY_POINTS = 30;

const MAX_FLOW_WORDS = 5;

const MIN_FLOW_WORD_LENGTH = 4;

const FLOW_WORD = /[A-Za-z0-9_]+/g;

export function flowWords(request: string): readonly string[] {
  const words: string[] = [];
  const seen = new Set<string>();
  for (const match of request.matchAll(FLOW_WORD)) {
    const word = match[0];
    if (word === undefined || word.length < MIN_FLOW_WORD_LENGTH || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    words.push(word);
    if (words.length === MAX_FLOW_WORDS) break;
  }
  return words;
}

export function flowEntryPoints(request: string, grepOutput: string): readonly string[] {
  if (flowWords(request).length === 0) return [];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const raw of grepOutput.split("\n")) {
    if (raw === "") continue;
    const pathEnd = raw.indexOf(":");
    if (pathEnd < 0) continue;
    const path = raw.slice(0, pathEnd);
    const remainder = raw.slice(pathEnd + 1);
    const lineEnd = remainder.indexOf(":");
    if (lineEnd < 0) continue;
    const line = Number.parseInt(remainder.slice(0, lineEnd), 10);
    if (!Number.isInteger(line) || line <= 0 || isSkippedPath(path)) continue;
    const entry = `${path}:${line}`;
    if (seen.has(entry)) continue;
    seen.add(entry);
    found.push(entry);
    if (found.length === MAX_FLOW_ENTRY_POINTS) return found;
  }
  return found;
}

export async function findFlowEntryPoints(directory: string, request: string): Promise<readonly string[]> {
  const words = flowWords(request);
  if (words.length === 0) return [];
  let stdout: string;
  try {
    ({ stdout } = await run(
      "git",
      ["--no-optional-locks", "grep", "--untracked", "-I", "-n", "-i", "-F", ...words.flatMap((word) => ["-e", word])],
      { cwd: directory, env: GIT_ENV, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException & { stderr?: string }).stderr === "") return [];
    throw error;
  }
  return flowEntryPoints(request, stdout);
}

export function traceLine(verdict: FlowVerdict): string {
  if (verdict === "traced") return "Trace: complete";
  if (verdict === "partial") return "Trace: partial";
  return "Trace: the reviewer did not declare its handoffs";
}

export const VERIFIED_HANDOFFS_HEADING = "Verified handoffs";

export const UNRESOLVED_HANDOFFS_HEADING = "Unresolved handoffs";

const CITATION = /(?=[A-Za-z0-9_./-]*[A-Za-z_./-])[A-Za-z0-9_./-]+:\d+/g;

export function flowPrompt(request: string, candidates: readonly string[]): string {
  const lines = [
    "Trace one behavior in this repository and report whether its handoffs connect.",
    "Use only the read, glob, and grep tools. You have no write, edit, or shell access.",
    "",
    `Behavior to trace, in your own words: ${request}`,
    "",
  ];
  if (candidates.length > 0) {
    lines.push("Candidate entry points supplied by the caller:");
    for (const candidate of candidates) lines.push(`- ${candidate}`);
    lines.push("Check each candidate yourself; a candidate that does not hold up is not evidence.");
  } else {
    lines.push("No candidate entry points were found; locate the trigger yourself with glob and grep before tracing.");
  }
  lines.push(
    "",
    "Follow the behavior from its trigger through calls, storage, or messages until a result a user or another system can observe.",
    `For each material handoff, cite the path:line on both sides that connects them.`,
    `List each handoff you verified under a "## ${VERIFIED_HANDOFFS_HEADING}" heading.`,
    `If you cannot connect a handoff, report it under a "## ${UNRESOLVED_HANDOFFS_HEADING}" heading with what you looked for, and do not conclude the result works or is broken from it.`,
    `End the report with a "## ${NOT_VERIFIED_HEADING_TEXT}" heading listing what you did not verify and why.`,
    "",
    "Report:",
    "- Open with a one-line verdict.",
    "- Number every finding in one sequence from 1 across the whole review, without restarting between groups of work.",
    "- Each finding with path, line, trigger (the condition that fires the defect), expected behavior, and actual behavior, stated in one or two sentences.",
    `- A finding states behavior that is wrong for a concrete caller or input: name the caller or input and the wrong outcome it receives. A statement of correct behavior, a hardening idea with no current wrong outcome, or a style remark is not a finding: put it under a "## ${NOT_FINDINGS_HEADING_TEXT}" heading and never number it.`,
    "- Write no comments yourself.",
  );
  return lines.join("\n");
}

function headingOf(line: string): string | null {
  const stripped = line.trim().replace(/^#+\s*/, "").replace(/:$/, "").trim();
  if (stripped === VERIFIED_HANDOFFS_HEADING) return VERIFIED_HANDOFFS_HEADING;
  if (stripped === UNRESOLVED_HANDOFFS_HEADING) return UNRESOLVED_HANDOFFS_HEADING;
  return null;
}

function sectionUnder(report: string, heading: string): string | null {
  const lines = report.split("\n");
  let start = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (headingOf(lines[index] ?? "") === heading) {
      start = index;
      break;
    }
  }
  if (start < 0) return null;
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (headingOf(line) !== null || /^#{1,6}\s/.test(line.trim())) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

function citations(body: string): readonly string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(CITATION)) {
    const text = match[0];
    if (text !== undefined) found.add(text);
  }
  return [...found];
}

export function unresolvedHandoffs(report: string): readonly string[] | null {
  const unresolved = sectionUnder(report, UNRESOLVED_HANDOFFS_HEADING);
  if (unresolved !== null) return citations(unresolved);
  const verified = sectionUnder(report, VERIFIED_HANDOFFS_HEADING);
  if (verified !== null && citations(verified).length > 0) return [];
  return null;
}

export type FlowVerdict = "traced" | "partial" | "undeclared";

export function flowVerdict(report: string): FlowVerdict {
  const unresolved = sectionUnder(report, UNRESOLVED_HANDOFFS_HEADING);
  if (unresolved !== null && citations(unresolved).length > 0) return "partial";
  const verified = sectionUnder(report, VERIFIED_HANDOFFS_HEADING);
  if (verified !== null && citations(verified).length > 0) return "traced";
  return "undeclared";
}

export const MAX_FLOW_REPAIRS = 1;

export function repairNeeded(verdict: FlowVerdict, repairsSoFar: number): boolean {
  return verdict === "undeclared" && repairsSoFar < MAX_FLOW_REPAIRS;
}

export function flowRepairPrompt(): string {
  return [
    "Your previous reply did not declare its handoffs under the two required headings, so the trace cannot be counted as verified.",
    "Reply with only the two sections below, in this order, and nothing else.",
    `Under a "## ${VERIFIED_HANDOFFS_HEADING}" heading, list every handoff you relied on, citing the path:line on both sides that connects them.`,
    `Under a "## ${UNRESOLVED_HANDOFFS_HEADING}" heading, list every handoff you could not connect, with what you looked for.`,
  ].join("\n");
}

export function composeFlowReport(original: string, repair: string): string {
  const sections: string[] = [];
  for (const heading of [VERIFIED_HANDOFFS_HEADING, UNRESOLVED_HANDOFFS_HEADING]) {
    const body = sectionUnder(repair, heading);
    if (body === null) continue;
    const trimmed = body.trim();
    sections.push(trimmed === "" ? `## ${heading}` : `## ${heading}\n${trimmed}`);
  }
  if (sections.length === 0) return original;
  return [original, ...sections].join("\n\n");
}
