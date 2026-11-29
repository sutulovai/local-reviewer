export const MAX_FINDING_SENTENCES = 3;

export const MAX_FINDING_LENGTH = 600;

export const MIN_FINDING_LENGTH = 40;

export const NOT_VERIFIED_HEADING_TEXT = "Not verified";

export const NOT_FINDINGS_HEADING_TEXT = "Notes (not findings)";

export const NOT_VERIFIED_SECTION_FALLBACK =
  "The reviewer did not state what it could not verify; nothing in this report was confirmed by running code or tests.";

export type ShapeIssueCode =
  | "no_numbered_findings"
  | "numbering_restarts"
  | "no_not_verified_section"
  | "finding_without_location"
  | "overlong_finding"
  | "finding_too_terse";

export interface ShapeIssue {
  readonly code: ShapeIssueCode;
  readonly detail: string;
}

export interface NumberedFinding {
  readonly number: number;
  readonly text: string;
}

const CITATION = /(?=[A-Za-z0-9_./-]*[A-Za-z_./-])[A-Za-z0-9_./-]+:\d+/g;

const NUMBERED_ITEM = /^\s*(?:\*\*)?(\d+)[.)]\s+/;

const UNFIXED_ISSUES_HEADING = "Shape issues the reviewer did not fix";

const FINDINGS_HEADING = /findings|defects|issues|problems/i;

const HEADING = /^#{1,6}\s+/;

const BOLD_LINE = /^\*\*(.+)\*\*:?\s*$/;

const NOT_VERIFIED_HEADING = /not verified/i;

const EXCLUDED_SECTION_HEADING =
  /not verified|notes \(not findings\)|verified handoffs|unresolved handoffs/i;

function headingText(line: string): string {
  return line.trim().replace(/^#+\s*/, "").trim();
}

function headingLabel(line: string): string | null {
  const trimmed = line.trim();
  if (trimmed === "") return null;
  if (HEADING.test(trimmed)) return headingText(trimmed);
  if (NUMBERED_ITEM.test(trimmed)) return null;
  const bold = BOLD_LINE.exec(trimmed);
  if (bold !== null) return (bold[1] ?? "").replace(/:$/, "").trim();
  if (trimmed.endsWith(":") && !NUMBERED_ITEM.test(trimmed)) return trimmed.slice(0, -1).trim();
  return null;
}

function isNotVerifiedHeading(line: string): boolean {
  const label = headingLabel(line);
  return label !== null && NOT_VERIFIED_HEADING.test(label);
}

function isExcludedHeading(line: string): boolean {
  const label = headingLabel(line);
  return label !== null && EXCLUDED_SECTION_HEADING.test(label);
}

function excludedSectionLines(lines: readonly string[]): ReadonlySet<number> {
  const hidden = new Set<number>();
  let inside = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmed = line.trim();
    const label = headingLabel(trimmed);
    const opensSection =
      label !== null &&
      (HEADING.test(trimmed) || BOLD_LINE.test(trimmed) || isExcludedHeading(trimmed));
    if (opensSection) inside = isExcludedHeading(trimmed);
    if (inside) hidden.add(index);
  }
  return hidden;
}

function hasCitation(line: string): boolean {
  return line.match(CITATION) !== null;
}

function findingsSectionLines(lines: readonly string[]): ReadonlySet<number> | null {
  const section = new Set<number>();
  let inside = false;
  let seen = false;
  let preamble = true;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const label = headingLabel(line);
    if (label !== null) {
      preamble = false;
      const ownHeading = HEADING.test(line.trim()) || BOLD_LINE.test(line.trim());
      inside =
        ownHeading &&
        label !== UNFIXED_ISSUES_HEADING.replace(/:$/, "") &&
        FINDINGS_HEADING.test(label) &&
        !EXCLUDED_SECTION_HEADING.test(label) &&
        !NOT_VERIFIED_HEADING.test(label);
      seen ||= inside;
    }
    if (preamble || inside) section.add(index);
  }
  return seen ? section : null;
}

function parseFindings(lines: readonly string[]): {
  readonly findings: readonly NumberedFinding[];
  readonly consumed: ReadonlySet<number>;
} {
  const hidden = excludedSectionLines(lines);
  const inFindings = findingsSectionLines(lines);
  const findings: NumberedFinding[] = [];
  const consumed = new Set<number>();
  for (let index = 0; index < lines.length; index += 1) {
    if (hidden.has(index) || (inFindings !== null && !inFindings.has(index))) continue;
    const line = lines[index] ?? "";
    const item = NUMBERED_ITEM.exec(line);
    const number = item?.[1];
    if (item === null || number === undefined) continue;
    const body = line.slice(item[0].length);
    const text: string[] = [item[0].includes("**") ? body.replace(/\*\*/, "") : body];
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

export function findingCitation(text: string): string | null {
  return text.match(CITATION)?.[0] ?? null;
}

const LINE_ITEM = String.raw`(?:\d+(?:-\d*)?|-\d+)`;

const LINE_LIST = `${LINE_ITEM}(?:\\s*,\\s*${LINE_ITEM})*`;

const PATH_CHARACTER = "[A-Za-z0-9_./-]";

function lineListCovers(list: string, line: number): boolean {
  for (const raw of list.split(",")) {
    const item = raw.trim();
    const dash = item.indexOf("-");
    if (dash < 0) {
      if (Number.parseInt(item, 10) === line) return true;
      continue;
    }
    if (dash === 0) {
      if (line <= Number.parseInt(item.slice(1), 10)) return true;
      continue;
    }
    const start = Number.parseInt(item.slice(0, dash), 10);
    const end = item.length > dash + 1 ? Number.parseInt(item.slice(dash + 1), 10) : null;
    if (end === null ? line >= start : start <= line && line <= end) return true;
  }
  return false;
}

export function cites(report: string, path: string, line: number): boolean {
  const escaped = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?<!${PATH_CHARACTER})${escaped}:(${LINE_LIST})`, "g");
  for (const match of report.matchAll(pattern)) {
    if (lineListCovers(match[1] ?? "", line)) return true;
  }
  return false;
}

export interface BatchReportParts {
  readonly verdict: string;
  readonly findings: readonly NumberedFinding[];
  readonly notes: readonly string[];
  readonly notVerified: readonly string[];
  readonly other: readonly string[];
}

const NOTES_HEADING = /notes/i;

export function batchReportParts(report: string): BatchReportParts {
  const lines = report.split("\n");
  const { findings, consumed } = parseFindings(lines);
  let mode: "body" | "notes" | "notVerified" | "other" = "body";
  let verdict = "";
  const notes: string[] = [];
  const notVerified: string[] = [];
  const other: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (consumed.has(index)) continue;
    const label = headingLabel(line);
    if (label !== null) {
      mode = isNotVerifiedHeading(line) ? "notVerified" : NOTES_HEADING.test(label) ? "notes" : "other";
      continue;
    }
    if (line.trim() === "") continue;
    if (mode === "body") {
      if (verdict === "") verdict = line.trim();
      else other.push(line);
      continue;
    }
    if (mode === "notes") notes.push(line);
    else if (mode === "notVerified") notVerified.push(line);
    else other.push(line);
  }
  return { verdict, findings, notes, notVerified, other };
}

function sentenceCount(text: string): number {
  return text.replace(CITATION, "").match(/[.!?]+(?=\s|$)/gm)?.length ?? 0;
}

function unnumberedFindingLines(lines: readonly string[], consumed: ReadonlySet<number>): number {
  const hidden = excludedSectionLines(lines);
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
  const hasNotVerified = lines.some(isNotVerifiedHeading);
  if (!hasNotVerified) {
    issues.push({ code: "no_not_verified_section", detail: "no heading mentions what was not verified" });
  }
  for (const finding of findings) {
    if (!hasCitation(finding.text)) {
      issues.push({ code: "finding_without_location", detail: `finding ${finding.number} has no path:line citation` });
    }
    if (finding.text.length < MIN_FINDING_LENGTH) {
      issues.push({
        code: "finding_too_terse",
        detail: `finding ${finding.number} is ${finding.text.length} characters, under the ${MIN_FINDING_LENGTH}-character minimum for a finding that states its consequence`,
      });
    }
    const sentences = sentenceCount(finding.text);
    const securityFinding = /\bsecurity\b/i.test(finding.text);
    if (!securityFinding && (sentences > MAX_FINDING_SENTENCES || finding.text.length > MAX_FINDING_LENGTH)) {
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

export function hasNotVerifiedSection(report: string): boolean {
  return report.split("\n").some(isNotVerifiedHeading);
}

export function ensureNotVerifiedSection(report: string): string {
  if (hasNotVerifiedSection(report)) return report;
  return `${report.trimEnd()}\n\n## ${NOT_VERIFIED_HEADING_TEXT}\n\n${NOT_VERIFIED_SECTION_FALLBACK}`;
}

export function unfixedIssuesBlock(issues: readonly ShapeIssue[]): string | null {
  if (issues.length === 0) return null;
  return [
    `${UNFIXED_ISSUES_HEADING}:`,
    ...issues.map((issue) => `- ${issue.code}: ${issue.detail}`),
  ].join("\n");
}

export function composeShapedReport(body: string, reviewerReport: string = body): string {
  const shaped = ensureNotVerifiedSection(body);
  const checked = ensureNotVerifiedSection(reviewerReport);
  const issues = shapeIssues(checked);
  const block = unfixedIssuesBlock(issues);
  const summary = summaryLine(issues, numberedFindings(checked).length);
  return block === null ? `${summary}\n\n${shaped}` : `${summary}\n\n${block}\n\n${shaped}`;
}

