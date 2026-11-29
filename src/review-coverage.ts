import type { AddedComment } from "./comment-lines.js";
import { candidateLimitComments, unaddressedComments } from "./comment-lines.js";
import type { TracedDefinition } from "./changed-definitions.js";
import type { ChangedDefinition, DefinitionReference } from "./changed-definitions.js";
import { untracedDefinitions } from "./changed-definitions.js";
import { MAX_TOTAL_PATCH_CHARS, patchesOverBudget } from "./review-prompt.js";
import type { ProjectCommandFacts } from "./project-commands.js";
import { unmentionedCommands } from "./project-commands.js";
import { composeShapedReport, cites, numberedFindings } from "./report-shape.js";
import type { ReviewInput } from "./review-selection.js";

export interface CoverageCounts {
  readonly total: number;
  readonly offered: number;
  readonly withoutPatch: number;
  readonly reasons: Readonly<Record<string, number>>;
}

export interface DispatchCounts {
  readonly planned: number;
  readonly attempted: number;
  readonly completed: number;
  readonly failed: number;
  readonly deferred: number;
  readonly patchesSent: number;
}

export function coverageCounts(
  inputs: readonly ReviewInput[],
  limit = MAX_TOTAL_PATCH_CHARS,
  sizeLimited: ReadonlySet<string> = patchesOverBudget(inputs, limit),
): CoverageCounts {
  const omitted = sizeLimited;
  const reasons: Record<string, number> = {};
  let offered = 0;
  let withoutPatch = 0;
  for (const input of inputs) {
    if (input.excluded === null && !omitted.has(input.path) && input.patch !== null) {
      offered += 1;
      continue;
    }
    withoutPatch += 1;
    const reason = coverageReason(input, omitted.has(input.path));
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  return { total: inputs.length, offered, withoutPatch, reasons };
}

function coverageReason(input: ReviewInput, omitted: boolean): string {
  if (omitted) return "by the size limit";
  if (input.excluded !== null) {
    if (input.excluded === "binary" || input.excluded === "too large") return input.excluded;
    if (input.excluded.startsWith("unreadable")) return "unreadable";
    return input.excluded;
  }
  if (input.status === "untracked") {
    return input.content !== null || input.contentRead === true
      ? "untracked, listed by path only"
      : "no content";
  }
  return "no patch";
}

export function coverageLine(counts: CoverageCounts, batches = 1, dispatch?: DispatchCounts): string {
  const breakdown = Object.entries(counts.reasons)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${count} ${reason}`)
    .join(", ");
  const reasons = breakdown === "" ? "" : ` (${breakdown})`;
  const plural = (count: number) => (count === 1 ? "" : "s");
  const base = `Coverage: ${counts.total} changed path${plural(counts.total)}, ${counts.offered} offered with ${counts.offered === 1 ? "its" : "their"} patch, ${counts.withoutPatch} listed without one${reasons}.`;
  const batchNoun = (count: number) => (count === 1 ? "batch" : "batches");
  if (dispatch === undefined) return `${base} ${batches} ${batchNoun(batches)}.`;
  if (dispatch.attempted === 0) {
    return `${base} ${batches} ${batchNoun(batches)} planned, none attempted. No patches sent.`;
  }
  if (dispatch.attempted === batches && dispatch.completed === dispatch.attempted) {
    return `${base} ${batches} ${batchNoun(batches)}.`;
  }
  return `${base} ${dispatch.planned} ${batchNoun(dispatch.planned)} planned, ${dispatch.attempted} attempted, ${dispatch.completed} completed, ${dispatch.failed} failed, ${dispatch.deferred} deferred.`;
}

export const MAX_APPENDED_ENTRIES = 20;

function cappedEntries(entries: readonly string[]): readonly string[] {
  if (entries.length <= MAX_APPENDED_ENTRIES) return entries;
  return [
    ...entries.slice(0, MAX_APPENDED_ENTRIES),
    `- … and ${entries.length - MAX_APPENDED_ENTRIES} more not shown.`,
  ];
}

function cappedUntracedEntries(untraced: readonly TracedDefinition[]): readonly string[] {
  const lines: string[] = [];
  let shown = 0;
  let hidden = 0;
  for (const entry of untraced) {
    const remaining = MAX_APPENDED_ENTRIES - shown;
    const take = remaining <= 0 ? [] : entry.references.slice(0, remaining);
    if (take.length > 0) {
      lines.push(`- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line}, reference not cited:`);
      for (const reference of take) lines.push(`  - ${reference.path}:${reference.line}`);
      shown += take.length;
    }
    hidden += entry.references.length - take.length;
  }
  if (hidden > 0) lines.push(`  … and ${hidden} more not shown.`);
  return lines;
}

export const DOCUMENTED_LIMITS_HEADING = "Documented limits not reported as defects";

export const UNUSED_CODE_CLAIMS_HEADING = "Unused-code claims checked against the whole-repository reference search";

const UNUSED_CODE_TERMS = /\b(?:unused|dead|never called|unreferenced|not referenced|no caller)\b/i;

const MAX_CLAIM_REFERENCES_SHOWN = 5;

export interface UnusedCodeClaim {
  readonly finding: number;
  readonly definition: ChangedDefinition;
  readonly references: readonly DefinitionReference[];
}

function namesDefinition(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`).test(text);
}

export function unusedCodeClaims(
  report: string,
  traced: readonly TracedDefinition[],
): readonly UnusedCodeClaim[] {
  const claims: UnusedCodeClaim[] = [];
  for (const finding of numberedFindings(report)) {
    if (UNUSED_CODE_TERMS.test(finding.text) === false) continue;
    for (const entry of traced) {
      if (namesDefinition(finding.text, entry.definition.name)) {
        claims.push({ finding: finding.number, definition: entry.definition, references: entry.references });
      }
    }
  }
  return claims;
}

function claimLine(claim: UnusedCodeClaim): string {
  const { finding, definition, references } = claim;
  const claimPart = `- Finding ${finding} calls ${definition.name} at ${definition.path}:${definition.line} unused or dead`;
  if (references.length === 0) return `${claimPart}; the search lists no references.`;
  const shown = references
    .slice(0, MAX_CLAIM_REFERENCES_SHOWN)
    .map((reference) => `${reference.path}:${reference.line}`)
    .join(", ");
  return `${claimPart}; the search lists ${references.length} reference${references.length === 1 ? "" : "s"}: ${shown}; contradicted.`;
}

function acceptedLimits(report: string, commentLines: readonly AddedComment[]): readonly AddedComment[] {
  const candidates = candidateLimitComments(commentLines);
  if (candidates.length === 0) return [];
  const findings = numberedFindings(report);
  return candidates.filter(
    (limit) => !findings.some((finding) => cites(finding.text, limit.path, limit.line)),
  );
}

const SPEC_DISAGREEMENT = /\bspec(?:ification|s)?\b/i;

export function limitsAgainstSpec(
  report: string,
  commentLines: readonly AddedComment[],
): readonly AddedComment[] {
  const findings = numberedFindings(report);
  return candidateLimitComments(commentLines).filter((limit) =>
    findings.some(
      (finding) => cites(finding.text, limit.path, limit.line) && SPEC_DISAGREEMENT.test(finding.text),
    ),
  );
}

export const LIMIT_AGAINST_SPEC_LINE =
  "- At least one documented limit was reported as a finding because it contradicts a requirement in the repository's specification.";

export const COMMENTS_NOT_JUDGED_LINE = "Comments were not judged: the repository sets no rule for comments.";

export function composeDiffResult(
  report: string,
  commentLines: readonly AddedComment[],
  tracedDefinitions: readonly TracedDefinition[],
  inputs: readonly ReviewInput[],
  reviewedBy: string,
  batches = 1,
  sizeLimited?: ReadonlySet<string>,
  commands?: ProjectCommandFacts,
  commentRule = true,
  dispatch?: DispatchCounts,
): string {
  const omitted = sizeLimited ?? patchesOverBudget(inputs, MAX_TOTAL_PATCH_CHARS);
  const unaddressed = commentRule ? unaddressedComments(report, commentLines) : [];
  const untraced = untracedDefinitions(report, tracedDefinitions);
  const limits = commentRule ? acceptedLimits(report, commentLines) : [];
  const againstSpec = commentRule ? limitsAgainstSpec(report, commentLines) : [];
  const excluded = inputs.filter((input) => input.excluded !== null);
  let content = report;
  if (!commentRule) {
    content += `\n\n${COMMENTS_NOT_JUDGED_LINE}`;
  }
  if (unaddressed.length > 0) {
    content += `\n\nAdded comments the reviewer did not address:\n${cappedEntries(
      unaddressed.map((comment) => `- ${comment.path}:${comment.line}`),
    ).join("\n")}`;
  }
  if (limits.length > 0 || againstSpec.length > 0) {
    const entries = cappedEntries(limits.map((limit) => `- ${limit.path}:${limit.line}`));
    const lines = againstSpec.length > 0 ? [...entries, LIMIT_AGAINST_SPEC_LINE] : entries;
    content += `\n\n${DOCUMENTED_LIMITS_HEADING}:\n${lines.join("\n")}`;
  }
  if (untraced.length > 0) {
    content += `\n\nChanged definitions the reviewer did not trace:\n${cappedUntracedEntries(untraced).join("\n")}`;
  }
  const claims = unusedCodeClaims(report, tracedDefinitions);
  if (claims.length > 0) {
    content += `\n\n${UNUSED_CODE_CLAIMS_HEADING}:\n${cappedEntries(claims.map(claimLine)).join("\n")}`;
  }
  if (commands !== undefined) {
    const unmentioned = unmentionedCommands(report, commands);
    if (unmentioned.length > 0) {
      content += `\n\nProject commands the report did not mention:\n${cappedEntries(
        unmentioned.map((fact) => `- ${fact.command} (defined in ${fact.where})`),
      ).join("\n")}`;
    }
  }
  if (excluded.length > 0) {
    content += `\n\nExcluded inputs (not reviewed):\n${cappedEntries(
      excluded.map((input) => `- ${input.path} (${input.status}): ${input.excluded}`),
    ).join("\n")}`;
  }
  const pathOnly = inputs.filter(
    (input) => input.excluded === null && (input.patch === null || omitted.has(input.path)),
  );
  if (pathOnly.length > 0) {
    content += `\n\nListed by path only (no patch offered):\n${cappedEntries(
      pathOnly.map((input) => `- ${input.path} (${input.status}): ${coverageReason(input, omitted.has(input.path))}`),
    ).join("\n")}`;
  }
  return `${coverageLine(coverageCounts(inputs, MAX_TOTAL_PATCH_CHARS, omitted), batches, dispatch)}\n${composeShapedReport(content, report)}\n\n${reviewedBy}`;
}

export function allExcludedResult(inputs: readonly ReviewInput[]): string {
  const excluded = inputs.filter((input) => input.excluded !== null);
  return [
    coverageLine(coverageCounts(inputs), 0, {
      planned: 0,
      attempted: 0,
      completed: 0,
      failed: 0,
      deferred: 0,
      patchesSent: 0,
    }),
    "",
    "Nothing was reviewed: every changed input was excluded.",
    "",
    "Excluded inputs (not reviewed):",
    ...excluded.map((input) => `- ${input.path} (${input.status}): ${input.excluded}`),
  ].join("\n");
}
