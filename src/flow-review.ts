import { isProsePath, isSkippedPath } from "./changed-definitions.js";
import { runGit } from "./git-invocation.js";
import { NOT_FINDINGS_HEADING_TEXT, NOT_VERIFIED_HEADING_TEXT } from "./report-shape.js";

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
  const source: string[] = [];
  const prose: string[] = [];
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
    (isProsePath(path) ? prose : source).push(entry);
  }
  return [...source, ...prose].slice(0, MAX_FLOW_ENTRY_POINTS);
}

const PINNED_ENTRY_POINT = /^[^\s:]+:[1-9]\d*$/;

export type EntryPointsInput =
  | { readonly ok: true; readonly points: readonly string[] }
  | { readonly ok: false; readonly reason: string };

export function entryPointsInput(input: unknown): EntryPointsInput | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const { entryPoints, flow } = input as { entryPoints?: unknown; flow?: unknown };
  if (entryPoints === undefined) return undefined;
  if (typeof flow !== "string" || flow === "") return { ok: false, reason: "entryPoints requires flow" };
  if (!Array.isArray(entryPoints) || entryPoints.length === 0) {
    return { ok: false, reason: "entryPoints must hold at least one path:line" };
  }
  if (entryPoints.length > MAX_FLOW_ENTRY_POINTS) {
    return { ok: false, reason: `entryPoints accepts at most ${MAX_FLOW_ENTRY_POINTS} path:line values` };
  }
  for (const entry of entryPoints) {
    if (typeof entry !== "string" || !PINNED_ENTRY_POINT.test(entry)) {
      return { ok: false, reason: `entryPoints entries must be path:line with a positive line; got "${String(entry)}"` };
    }
  }
  return { ok: true, points: [...new Set(entryPoints as string[])] };
}

function gitNoMatches(error: unknown): boolean {
  return (error as { code?: unknown }).code === 1;
}

export interface FlowEntrySearch {
  readonly candidates: readonly string[];
  readonly incomplete: boolean;
}

export async function findFlowEntryPoints(directory: string, request: string): Promise<FlowEntrySearch> {
  const words = flowWords(request);
  if (words.length === 0) return { candidates: [], incomplete: false };
  let stdout: string;
  try {
    stdout = await runGit(directory, [
      "grep",
      "--untracked",
      "-I",
      "-n",
      "-i",
      "-F",
      ...words.flatMap((word) => ["-e", word]),
    ]);
  } catch (error) {
    if (gitNoMatches(error)) return { candidates: [], incomplete: false };
    return { candidates: [], incomplete: true };
  }
  return { candidates: flowEntryPoints(request, stdout), incomplete: false };
}

export function traceLine(verdict: FlowVerdict): string {
  if (verdict === "traced") return "Trace: complete";
  if (verdict === "partial") return "Trace: partial";
  return "Trace: the reviewer did not declare its handoffs";
}

export const VERIFIED_HANDOFFS_HEADING = "Verified handoffs";

export const UNRESOLVED_HANDOFFS_HEADING = "Unresolved handoffs";

const CITATION = /(?=[A-Za-z0-9_./-]*[A-Za-z_./-])[A-Za-z0-9_./-]+:\d+/g;

export function flowPrompt(request: string, candidates: readonly string[], searchIncomplete = false): string {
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
    if (searchIncomplete) {
      lines.push(
        "The entry-point search failed partway; the candidates may not cover the repository, so locate further triggers yourself.",
      );
    }
  } else if (searchIncomplete) {
    lines.push("The entry-point search failed; locate the trigger yourself with glob and grep before tracing.");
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

const LOCATION = /(?<![A-Za-z0-9_./-])((?:[A-Za-z0-9_./-]*[A-Za-z_./-])?):(\d+(?:-\d+)?)/g;

function lineLocations(line: string): readonly string[] {
  const found = new Set<string>();
  let lastPath: string | undefined;
  for (const match of line.matchAll(LOCATION)) {
    const path = match[1];
    if (path !== undefined && path !== "") lastPath = path;
    if (lastPath !== undefined) found.add(`${lastPath}:${match[2]}`);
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

const EXPLICIT_EMPTY_LINE = /^(?:[-*]\s*)?(?:none|nothing|no unresolved handoffs(?:\s+remain)?)(?:$|[.!]|\s*[—:]\s)/i;

function explicitEmptySection(body: string): boolean {
  const lines = body.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  return lines.every((line) => EXPLICIT_EMPTY_LINE.test(line));
}

export function flowVerdict(report: string): FlowVerdict {
  const unresolved = sectionUnder(report, UNRESOLVED_HANDOFFS_HEADING);
  const verified = sectionUnder(report, VERIFIED_HANDOFFS_HEADING);
  const sides = (verified ?? "")
    .split("\n")
    .map((line) => lineLocations(line.trim()).length)
    .filter((count) => count > 0);
  const twoSided = sides.filter((count) => count >= 2).length;
  const oneSided = sides.length - twoSided;
  const unresolvedEmpty = unresolved !== null && explicitEmptySection(unresolved);
  const unresolvedContent = unresolved !== null && !unresolvedEmpty;
  if (twoSided > 0 && oneSided === 0 && unresolvedEmpty) return "traced";
  if (twoSided > 0 && (oneSided > 0 || unresolvedContent)) return "partial";
  if (unresolvedContent) return "partial";
  return "undeclared";
}

export function declaredCompleteNote(): string {
  return "The reviewer declared this trace complete: every declared handoff cites evidence on both sides and the unresolved list is empty.";
}

export const MAX_FLOW_REPAIRS = 1;

export function repairNeeded(verdict: FlowVerdict, repairsSoFar: number): boolean {
  return verdict !== "traced" && repairsSoFar < MAX_FLOW_REPAIRS;
}

export function flowRepairPrompt(verdict: FlowVerdict = "undeclared"): string {
  const sections = [
    "Reply with only the two sections below, in this order, and nothing else.",
    `Under a "## ${VERIFIED_HANDOFFS_HEADING}" heading, list every handoff you relied on, citing the path:line on both sides that connects them.`,
    `Under a "## ${UNRESOLVED_HANDOFFS_HEADING}" heading, list every handoff you could not connect, with what you looked for.`,
  ];
  if (verdict === "partial") {
    return [
      "Your report leaves handoffs unresolved or cited on one side only, so the trace counts as partial.",
      "You still have the read, glob, and grep tools.",
      "For each unresolved handoff, read the files you said you did not open and look for the evidence before you keep it unresolved.",
      ...sections,
      "When no handoff is left unresolved, write only the word None under that heading.",
    ].join("\n");
  }
  return [
    "Your previous reply did not declare its handoffs under the two required headings, so the trace cannot be counted as verified.",
    ...sections,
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
  return [withoutHandoffSections(original), ...sections].join("\n\n");
}

function withoutHandoffSections(report: string): string {
  const kept: string[] = [];
  let skipping = false;
  for (const line of report.split("\n")) {
    if (headingOf(line) !== null) {
      skipping = true;
      continue;
    }
    if (skipping && /^#{1,6}\s/.test(line.trim())) skipping = false;
    if (!skipping) kept.push(line);
  }
  return kept.join("\n").trimEnd();
}
