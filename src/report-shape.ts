export const MAX_FINDING_SENTENCES = 3;

export const MAX_FINDING_LENGTH = 600;

export type ShapeIssueCode =
  | "no_numbered_findings"
  | "numbering_restarts"
  | "no_not_verified_section"
  | "finding_without_location"
  | "overlong_finding";

export interface ShapeIssue {
  readonly code: ShapeIssueCode;
  readonly detail: string;
}

export interface NumberedFinding {
  readonly number: number;
  readonly text: string;
}

const CITATION = /(?=[A-Za-z0-9_./-]*[A-Za-z_./-])[A-Za-z0-9_./-]+:\d+/g;

const NUMBERED_ITEM = /^\s*(\d+)[.)]\s+/;

const HEADING = /^#{1,6}\s+/;

const NOT_VERIFIED_HEADING = /not verified/i;

function headingText(line: string): string {
  return line.trim().replace(/^#+\s*/, "").trim();
}

function notVerifiedLines(lines: readonly string[]): ReadonlySet<number> {
  const hidden = new Set<number>();
  let inside = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (HEADING.test(line)) {
      inside = NOT_VERIFIED_HEADING.test(headingText(line));
    }
    if (inside) hidden.add(index);
  }
  return hidden;
}

function hasCitation(line: string): boolean {
  return line.match(CITATION) !== null;
}

function parseFindings(lines: readonly string[]): {
  readonly findings: readonly NumberedFinding[];
  readonly consumed: ReadonlySet<number>;
} {
  const hidden = notVerifiedLines(lines);
  const findings: NumberedFinding[] = [];
  const consumed = new Set<number>();
  for (let index = 0; index < lines.length; index += 1) {
    if (hidden.has(index)) continue;
    const line = lines[index] ?? "";
    const item = NUMBERED_ITEM.exec(line);
    const number = item?.[1];
    if (item === null || number === undefined) continue;
    const text: string[] = [line.slice(item[0].length)];
    consumed.add(index);
    let cursor = index + 1;
    while (cursor < lines.length) {
      const next = lines[cursor] ?? "";
      if (HEADING.test(next) || NUMBERED_ITEM.test(next) || next.trim() === "") break;
      text.push(next);
      consumed.add(cursor);
      cursor += 1;
    }
    findings.push({ number: Number.parseInt(number, 10), text: text.join("\n") });
  }
  return { findings, consumed };
}

export function numberedFindings(report: string): readonly NumberedFinding[] {
  return parseFindings(report.split("\n")).findings;
}

function sentenceCount(text: string): number {
  return text.replace(CITATION, "").match(/[.!?]+(?=\s|$)/gm)?.length ?? 0;
}

function unnumberedFindingLines(lines: readonly string[], consumed: ReadonlySet<number>): number {
  const hidden = notVerifiedLines(lines);
  let count = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (HEADING.test(line) || hidden.has(index) || consumed.has(index)) continue;
    if (hasCitation(line)) count += 1;
  }
  return count;
}

export function shapeIssues(report: string): readonly ShapeIssue[] {
  const lines = report.split("\n");
  const { findings, consumed } = parseFindings(lines);
  const issues: ShapeIssue[] = [];
  if (findings.length === 0 && unnumberedFindingLines(lines, consumed) > 0) {
    issues.push({ code: "no_numbered_findings", detail: "the report states findings without numbering them" });
  }
  for (let index = 0; index < findings.length; index += 1) {
    const finding = findings[index];
    if (finding === undefined) continue;
    const expected = index + 1;
    if (finding.number !== expected) {
      issues.push({
        code: "numbering_restarts",
        detail: `finding ${expected} is numbered ${finding.number}, expected a single sequence from 1`,
      });
      break;
    }
  }
  const hasNotVerified = lines.some((line) => HEADING.test(line) && NOT_VERIFIED_HEADING.test(headingText(line)));
  if (!hasNotVerified) {
    issues.push({ code: "no_not_verified_section", detail: "no heading mentions what was not verified" });
  }
  for (const finding of findings) {
    if (!hasCitation(finding.text)) {
      issues.push({ code: "finding_without_location", detail: `finding ${finding.number} has no path:line citation` });
    }
    const sentences = sentenceCount(finding.text);
    if (sentences > MAX_FINDING_SENTENCES || finding.text.length > MAX_FINDING_LENGTH) {
      issues.push({
        code: "overlong_finding",
        detail: `finding ${finding.number} is ${sentences} sentences and ${finding.text.length} characters`,
      });
    }
  }
  return issues;
}

export function summaryLine(issues: readonly ShapeIssue[], findingCount: number): string {
  const count = issues.length;
  const shapePart = count === 0 ? "no shape issues" : `${count} shape issue${count === 1 ? "" : "s"}`;
  const missingList = issues.some((issue) => issue.code === "no_not_verified_section");
  const listPart = missingList ? 'the report has no "Not verified" section' : 'see "Not verified" at the end';
  return `Review: ${findingCount} finding${findingCount === 1 ? "" : "s"}, ${shapePart}, ${listPart}`;
}

export function shapeRepairPrompt(): string {
  return [
    "Do not redo the review. Restate the same report in the required shape, keeping every finding and every piece of evidence you already have:",
    "- Open with a one-line verdict.",
    "- number every finding across the whole review in one sequence from 1, without restarting between groups of work.",
    "- State each finding in one or two sentences and cite the `path:line` that supports it.",
    "- Write each finding in the security category in full prose covering trigger, consequence, and fix.",
    "- End with a \"Not verified\" section listing what you did not verify and why.",
    "Add nothing you have not already established, and drop nothing.",
  ].join("\n");
}
