import type { DefinitionReference, TracedDefinition } from "./changed-definitions.js";
import type { DispatchCounts } from "./review-coverage.js";
import {
  NOT_FINDINGS_HEADING_TEXT,
  NOT_VERIFIED_HEADING_TEXT,
  batchReportParts,
  findingCitation,
} from "./report-shape.js";
import { NO_FINDINGS_LINE } from "./review-prompt.js";
import { REVIEW_TIMEOUT_MS } from "./review-limits.js";
import type { PreflightBudget, ReviewInput } from "./review-selection.js";

export const MAX_CONCURRENT_BATCHES = 3;

export function batchConcurrency(env: Partial<Record<string, string>> = process.env): number {
  const raw = env.LOCAL_REVIEWER_BATCH_CONCURRENCY;
  if (raw === undefined) return MAX_CONCURRENT_BATCHES;
  const trimmed = raw.trim();
  if (/^[0-9]+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (parsed >= 1) return Math.min(parsed, MAX_CONCURRENT_BATCHES);
  }
  throw new Error(
    `Invalid LOCAL_REVIEWER_BATCH_CONCURRENCY "${raw}": not an integer from 1 to ${MAX_CONCURRENT_BATCHES}; refused instead of silently substituting the default ${MAX_CONCURRENT_BATCHES}.`,
  );
}

export const ASK_BATCH_THRESHOLD = 5;

export const UNATTENDED_BATCHES_INSTRUCTION =
  'When no user can answer, because the session runs unattended, call this tool again with batches set to "all" and say in your reply that the choice was made for that reason.';

export type RequestedBatches = number | "all";

export function batchesInput(input: unknown): RequestedBatches | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const batches = (input as { batches?: unknown }).batches;
  if (batches === undefined) return undefined;
  if (batches === "all") return "all";
  if (typeof batches === "number" && Number.isInteger(batches) && batches >= 1) return batches;
  throw new Error(
    `Invalid batches ${JSON.stringify(batches)}: must be a positive integer or "all"; refused instead of silently ignored.`,
  );
}

export function needsBatchesQuestion(requested: RequestedBatches | undefined, planned: number): boolean {
  return requested === undefined && planned > ASK_BATCH_THRESHOLD;
}

export function selectedBatchCount(requested: RequestedBatches | undefined, planned: number): number {
  if (planned <= ASK_BATCH_THRESHOLD) return planned;
  return typeof requested === "number" ? Math.min(requested, planned) : planned;
}

export function batchesQuestionResult(
  coverage: string,
  batches: readonly ReviewBatch[],
  concurrency: number,
): { readonly content: string } {
  const minutesPerBatch = REVIEW_TIMEOUT_MS / 60_000;
  const minutes = Math.ceil(batches.length / concurrency) * minutesPerBatch;
  return {
    content: [
      coverage,
      "",
      "How many batches should the review run, or should it run all of them?",
      "",
      `The review would run ${batches.length} batches:`,
      ...batches.map((batch) => `- ${batch.name}`),
      "",
      `Worst-case time: about ${minutes} minutes (${minutesPerBatch} minutes per batch, ${batches.length} batches, ${concurrency} running at once).`,
      "",
      UNATTENDED_BATCHES_INSTRUCTION,
    ].join("\n"),
  };
}

export const MIN_MERGE_CHARS = 20_000;

export interface ContextPatch {
  readonly path: string;
  readonly name: string;
  readonly patch: string;
  readonly truncated: boolean;
}

export interface ReviewBatch {
  readonly name: string;
  readonly inputs: readonly ReviewInput[];
  readonly context: readonly ContextPatch[];
  readonly omitted: ReadonlySet<string>;
}

export interface BatchPlan {
  readonly batches: readonly ReviewBatch[];
}

export type BatchFailure = "setup-error" | "failed" | "timeout" | "empty" | "cancelled" | "unusable";

export interface BatchOutcome {
  readonly name: string;
  readonly paths: readonly string[];
  readonly report: string | null;
  readonly failure?: BatchFailure;
  readonly failureDetail?: string;
  readonly deferred?: boolean;
}

export type BatchRunOutcome = Pick<BatchOutcome, "report" | "failure" | "failureDetail"> & {
  readonly unconfirmedRemoval?: string;
};

const SECRET_VALUE_PATTERN = /\b(api[_-]?key|access[_-]?token|token|secret|password|authorization)s?\b\s*[:=]\s*\S+/gi;
const BEARER_PATTERN = /\bbearer\s+\S+/gi;
const LONG_BLOB_PATTERN = /[A-Za-z0-9_-]{24,}/g;

export function sanitizeDetail(text: string): string {
  return text
    .replace(SECRET_VALUE_PATTERN, "$1=<redacted>")
    .replace(BEARER_PATTERN, "Bearer <redacted>")
    .replace(LONG_BLOB_PATTERN, "<redacted>");
}

function failureLabel(outcome: Pick<BatchOutcome, "failure">): string {
  switch (outcome.failure) {
    case "timeout":
      return "timed out";
    case "cancelled":
      return "was cancelled";
    case "setup-error":
      return "failed: session setup error";
    case "failed":
      return "failed";
    case "unusable":
      return "returned no usable report";
    default:
      return "returned no report";
  }
}

export function batchFailureSummary(outcomes: readonly BatchRunOutcome[]): string {
  const counts = new Map<string, number>();
  for (const outcome of outcomes) {
    if (outcome.report !== null && outcome.report.trim() !== "") continue;
    const label = failureLabel(outcome);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, count]) => `${count} ${label}`).join(", ");
}

export function patchesSentCount(attemptedBatches: readonly ReviewBatch[]): number {
  return attemptedBatches.reduce(
    (total, batch) =>
      total + batch.inputs.filter((input) => input.patch !== null && !batch.omitted.has(input.path)).length,
    0,
  );
}

export function batchDispatch(
  planned: number,
  attemptedBatches: readonly ReviewBatch[],
  outcomes: readonly BatchRunOutcome[],
  deferredBatches: readonly ReviewBatch[],
): DispatchCounts {
  const attempted = attemptedBatches.length;
  const completed = outcomes.filter((outcome) => outcome.report !== null && outcome.report.trim() !== "").length;
  return {
    planned,
    attempted,
    completed,
    failed: attempted - completed,
    deferred: deferredBatches.length,
    patchesSent: patchesSentCount(attemptedBatches),
  };
}

function byPath(a: string, b: string): number {
  return a.localeCompare(b);
}

function groupSize(paths: readonly string[], patchChars: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const path of paths) total += patchChars.get(path) ?? 0;
  return total;
}

function commonDirectory(paths: readonly string[]): string {
  let common: readonly string[] | null = null;
  for (const path of paths) {
    const parts = path.split("/");
    parts.pop();
    if (common === null) {
      common = parts;
      continue;
    }
    let shared = 0;
    while (shared < common.length && shared < parts.length && common[shared] === parts[shared]) shared += 1;
    common = common.slice(0, shared);
  }
  return common === null || common.length === 0 ? "" : common.join("/");
}

function commonDirectoryDepth(paths: readonly string[]): number {
  const directory = commonDirectory(paths);
  return directory === "" ? 0 : directory.split("/").length;
}

function splitGroup(
  paths: readonly string[],
  patchChars: ReadonlyMap<string, number>,
  limit: number,
): string[][] {
  if (groupSize(paths, patchChars) <= limit) return [[...paths]];
  if (paths.length === 1) return [[paths[0] ?? ""]];
  const prefix = commonDirectory(paths);
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const relative = prefix === "" ? path : path.slice(prefix.length + 1);
    const slash = relative.indexOf("/");
    const key = slash === -1 ? "" : relative.slice(0, slash);
    const members = groups.get(key) ?? [];
    members.push(path);
    groups.set(key, members);
  }
  if (groups.size === 1) return chunkToFit(paths, patchChars, limit);
  const keys = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  const result: string[][] = [];
  for (const key of keys) {
    const members = groups.get(key);
    if (members !== undefined) result.push(...splitGroup(members, patchChars, limit));
  }
  return result;
}

function chunkToFit(
  paths: readonly string[],
  patchChars: ReadonlyMap<string, number>,
  limit: number,
): string[][] {
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentSize = 0;
  for (const path of paths) {
    const size = patchChars.get(path) ?? 0;
    if (size > limit) {
      if (current.length > 0) chunks.push(current);
      chunks.push([path]);
      current = [];
      currentSize = 0;
      continue;
    }
    if (currentSize + size > limit && current.length > 0) {
      chunks.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(path);
    currentSize += size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function mergeSmallGroups(
  groups: readonly string[][],
  patchChars: ReadonlyMap<string, number>,
  limit: number,
): string[][] {
  let current = groups.map((group) => [...group]);
  let merged = true;
  while (merged) {
    merged = false;
    current.sort((a, b) => (a[0] ?? "").localeCompare(b[0] ?? ""));
    for (let index = 0; index < current.length; index += 1) {
      const group = current[index] ?? [];
      if (groupSize(group, patchChars) >= MIN_MERGE_CHARS) continue;
      let best = -1;
      let bestDepth = -1;
      let bestSize = -1;
      for (let other = 0; other < current.length; other += 1) {
        if (other === index) continue;
        const target = current[other] ?? [];
        const combined = groupSize(group, patchChars) + groupSize(target, patchChars);
        if (combined > limit) continue;
        const depth = commonDirectoryDepth([...group, ...target]);
        const size = groupSize(target, patchChars);
        if (depth > bestDepth || (depth === bestDepth && (bestSize === -1 || size < bestSize))) {
          best = other;
          bestDepth = depth;
          bestSize = size;
        }
      }
      if (best === -1) continue;
      const target = current[best] ?? [];
      current[index] = [...group, ...target].sort(byPath);
      current.splice(best, 1);
      merged = true;
      break;
    }
  }
  return current;
}

function referencesOf(entry: TracedDefinition): readonly DefinitionReference[] {
  return entry.allReferences ?? entry.references;
}

function entryPointsOf(
  paths: readonly string[],
  entriesByPath: ReadonlyMap<string, readonly TracedDefinition[]>,
  external: ReadonlySet<TracedDefinition>,
): readonly string[] {
  const names = new Set<string>();
  for (const path of paths) {
    for (const entry of entriesByPath.get(path) ?? []) {
      if (external.has(entry)) names.add(entry.definition.name);
    }
  }
  return [...names].sort(byPath);
}

function batchName(paths: readonly string[]): string {
  if (paths.length === 0) return "top-level files";
  const directory = commonDirectory(paths);
  if (directory !== "") return capName(directory);
  const tops = [...new Set(paths.map((path) => path.split("/")[0] ?? ""))].sort(byPath);
  const head = tops.slice(0, 3).join(" + ");
  return capName(tops.length > 3 ? `${head} + ${tops.length - 3} more` : head);
}

const MAX_BATCH_NAME_CHARS = 60;

function capName(name: string): string {
  return name.length > MAX_BATCH_NAME_CHARS ? `${name.slice(0, MAX_BATCH_NAME_CHARS - 1)}…` : name;
}

function uniqueBatchNames(pathGroups: readonly (readonly string[])[]): readonly string[] {
  const ordered = pathGroups
    .map((paths, index) => ({ index, base: batchName(paths), first: paths[0] ?? "" }))
    .sort((a, b) => a.first.localeCompare(b.first));
  const used = new Map<string, number>();
  const names = new Array<string>(pathGroups.length);
  for (const entry of ordered) {
    const seen = used.get(entry.base) ?? 0;
    used.set(entry.base, seen + 1);
    names[entry.index] = seen === 0 ? entry.base : `${entry.base} #${seen + 1}`;
  }
  return names;
}

function buildContext(
  paths: readonly string[],
  referencingEntries: ReadonlyMap<string, readonly TracedDefinition[]>,
  tracedOrder: ReadonlyMap<TracedDefinition, number>,
  batchOfPath: ReadonlyMap<string, number>,
  patchText: ReadonlyMap<string, string>,
  budget: number,
): readonly ContextPatch[] {
  const members = new Set(paths);
  const matched = new Set<TracedDefinition>();
  for (const path of paths) {
    for (const entry of referencingEntries.get(path) ?? []) matched.add(entry);
  }
  const needed = new Map<string, string>();
  for (const entry of [...matched].sort((a, b) => (tracedOrder.get(a) ?? 0) - (tracedOrder.get(b) ?? 0))) {
    const defined = entry.definition.path;
    if (members.has(defined)) continue;
    if (batchOfPath.get(defined) === undefined) continue;
    if (!needed.has(defined)) needed.set(defined, entry.definition.name);
  }
  const context: ContextPatch[] = [];
  let remaining = budget;
  for (const path of [...needed.keys()].sort(byPath)) {
    const patch = patchText.get(path) ?? "";
    const take = Math.min(patch.length, remaining);
    context.push({
      path,
      name: needed.get(path) ?? "",
      patch: patch.slice(0, take),
      truncated: take < patch.length,
    });
    remaining -= take;
  }
  return context;
}

export function planBatches(
  inputs: readonly ReviewInput[],
  traced: readonly TracedDefinition[],
  limit: number,
  budget?: PreflightBudget,
): BatchPlan {
  const candidates = inputs.filter((input) => input.excluded === null);
  candidates.sort((a, b) => byPath(a.path, b.path));
  const changedPaths = new Set(inputs.map((input) => input.path));
  const patchChars = new Map<string, number>();
  const patchText = new Map<string, string>();
  for (const input of candidates) {
    patchChars.set(input.path, input.patch?.length ?? 0);
    if (input.patch !== null) patchText.set(input.path, input.patch);
  }
  const paths = candidates.map((input) => input.path);
  if (groupSize(paths, patchChars) <= limit) {
    return {
      batches: [
        { name: batchName(paths), inputs: candidates, context: [], omitted: new Set<string>() },
      ],
    };
  }
  const parent = new Map<string, string>();
  for (const path of paths) parent.set(path, path);
  const find = (path: string): string => {
    const root = parent.get(path);
    if (root === undefined || root === path) return root ?? path;
    const top = find(root);
    parent.set(path, top);
    return top;
  };
  const entriesByPath = new Map<string, TracedDefinition[]>();
  const externalEntries = new Set<TracedDefinition>();
  const referencingEntries = new Map<string, TracedDefinition[]>();
  const tracedOrder = new Map<TracedDefinition, number>();
  if (budget !== undefined) budget.groupScans += 1;
  for (const entry of traced) {
    tracedOrder.set(entry, tracedOrder.size);
    const defined = entry.definition.path;
    const own = entriesByPath.get(defined) ?? [];
    own.push(entry);
    entriesByPath.set(defined, own);
    if (referencesOf(entry).some((reference) => !changedPaths.has(reference.path))) {
      externalEntries.add(entry);
    }
    for (const reference of referencesOf(entry)) {
      const refs = referencingEntries.get(reference.path) ?? [];
      refs.push(entry);
      referencingEntries.set(reference.path, refs);
    }
    if (!parent.has(defined)) continue;
    for (const reference of referencesOf(entry)) {
      if (reference.path === defined || !parent.has(reference.path)) continue;
      const a = find(defined);
      const b = find(reference.path);
      if (a !== b) parent.set(a, b);
    }
  }
  const components = new Map<string, string[]>();
  for (const path of paths) {
    const root = find(path);
    const members = components.get(root) ?? [];
    members.push(path);
    components.set(root, members);
  }
  const pieces = [...components.values()].flatMap((component) => splitGroup(component, patchChars, limit));
  const named = mergeSmallGroups(pieces, patchChars, limit).map((group) => ({
    paths: group,
    entryPoints: entryPointsOf(group, entriesByPath, externalEntries),
  }));
  named.sort((a, b) => {
    const aEntry = a.entryPoints.length > 0 ? 0 : 1;
    const bEntry = b.entryPoints.length > 0 ? 0 : 1;
    if (aEntry !== bEntry) return aEntry - bEntry;
    return (a.paths[0] ?? "").localeCompare(b.paths[0] ?? "");
  });
  const batchOfPath = new Map<string, number>();
  named.forEach((group, index) => {
    for (const path of group.paths) batchOfPath.set(path, index);
  });
  const names = uniqueBatchNames(named.map((group) => group.paths));
  const batches = named.map((group, index) => {
    const omitted = new Set<string>(
      group.paths.length === 1 && group.paths.length > 0 && (patchChars.get(group.paths[0] ?? "") ?? 0) > limit
        ? [group.paths[0] ?? ""]
        : [],
    );
    const included = group.paths.reduce(
      (total, path) => (omitted.has(path) ? total : total + (patchChars.get(path) ?? 0)),
      0,
    );
    const context = buildContext(
      group.paths,
      referencingEntries,
      tracedOrder,
      batchOfPath,
      patchText,
      limit - included,
    );
    return {
      name: names[index] ?? "",
      inputs: candidates.filter((input) => group.paths.includes(input.path)),
      context,
      omitted,
    };
  });
  return { batches };
}

const MAX_ECHOED_REPLY_CHARS = 600;

function cappedReply(detail: string): string {
  const flat = detail.replace(/\s+/g, " ").trim();
  return flat.length > MAX_ECHOED_REPLY_CHARS ? `${flat.slice(0, MAX_ECHOED_REPLY_CHARS)}…` : flat;
}

export function unusableReportHeadline(detail: string): string {
  return `Review failed: the review returned no usable report (it numbered no findings and did not carry the line "${NO_FINDINGS_LINE}" backed by a Not verified section). The reply was: ${cappedReply(sanitizeDetail(detail))}`;
}

function notReviewedReason(outcome: BatchOutcome): string {
  if (outcome.deferred === true) {
    return "Not reviewed: the requested batch count stopped before this batch.";
  }
  const detail = outcome.failureDetail === undefined ? "" : sanitizeDetail(outcome.failureDetail);
  switch (outcome.failure) {
    case "timeout":
      return "Not reviewed: the review of this batch timed out.";
    case "empty":
      return "Not reviewed: the child session returned an empty report.";
    case "unusable":
      return (
        'Not reviewed: the batch reply is not a usable report (it numbered no findings and did not carry the line "No defects found." backed by a Not verified section). The reply was: ' +
        cappedReply(detail)
      );
    case "cancelled":
      return `Not reviewed: the review of this batch was cancelled${detail === "" ? "" : `: ${detail}`}.`;
    case "setup-error":
      return `Not reviewed: the batch failed: session setup error: ${detail === "" ? "the child session could not be created" : detail}.`;
    case "failed":
      return `Not reviewed: the batch failed: ${detail === "" ? "the child session's review turn failed" : detail}.`;
    default:
      return "Not reviewed: the review of this batch timed out or returned no report.";
  }
}

export function usableBatchReport(report: string): boolean {
  const parts = batchReportParts(report);
  if (parts.findings.length > 0) return true;
  if (parts.notVerified.length === 0) return false;
  return report.split("\n").some((line) => line.trim() === NO_FINDINGS_LINE);
}

export function mergeBatchResults(outcomes: readonly BatchOutcome[], omissions?: readonly string[]): string {
  const findingLines: string[] = [];
  const batchSections: string[] = [];
  const seenFindings = new Set<string>();
  let nextNumber = 0;
  for (const outcome of outcomes) {
    if (outcome.report === null || outcome.report.trim() === "") {
      const reason = notReviewedReason(outcome);
      batchSections.push(
        [
          `## Batch: ${outcome.name} (not reviewed)`,
          "",
          reason,
          "",
          "Paths in this batch:",
          ...outcome.paths.map((path) => `- ${path}`),
        ].join("\n"),
      );
      continue;
    }
    const parts = batchReportParts(outcome.report);
    for (const finding of parts.findings) {
      const citation = findingCitation(finding.text);
      const key = `${citation ?? ""} ${finding.text.replace(/\s+/g, " ").trim()}`;
      if (seenFindings.has(key)) continue;
      seenFindings.add(key);
      nextNumber += 1;
      const [first, ...rest] = finding.text.split("\n");
      findingLines.push(`${nextNumber}. [${outcome.name}] ${first ?? ""}`, ...rest);
    }
    const lines = [`## Batch: ${outcome.name}`, ""];
    for (const line of parts.other) lines.push(line);
    if (parts.notes.length > 0) {
      lines.push("", `${NOT_FINDINGS_HEADING_TEXT}:`, "", ...parts.notes);
    }
    lines.push(
      "",
      `${NOT_VERIFIED_HEADING_TEXT}:`,
      "",
      ...(parts.notVerified.length > 0 ? parts.notVerified : ["- The reviewer stated nothing for this batch."]),
    );
    batchSections.push(lines.join("\n"));
  }
  const attempted = outcomes.filter((outcome) => outcome.deferred !== true).length;
  const failed = outcomes.filter(
    (outcome) => outcome.deferred !== true && (outcome.report === null || outcome.report.trim() === ""),
  ).length;
  const batchWord = attempted === 1 ? "batch" : "batches";
  const count = findingLines.length;
  const failurePart =
    failed === 0 ? "" : `; ${batchFailureSummary(outcomes.filter((outcome) => outcome.deferred !== true))}`;
  const head =
    count > 0
      ? `The review found ${count} finding${count === 1 ? "" : "s"} across ${attempted} ${batchWord}${failurePart}.`
      : failed === 0
        ? `The review found no defects across ${attempted} ${batchWord}.`
        : attempted > 0 && failed === attempted
          ? `Review failed: every batch failed (${batchFailureSummary(outcomes.filter((outcome) => outcome.deferred !== true))}).`
          : `The review found no findings across ${attempted} ${batchWord}${failurePart}.`;
  const findingsSection = ["## Findings", "", ...(findingLines.length > 0 ? findingLines : ["None."])].join("\n");
  const omissionLines = omissions === undefined || omissions.length === 0 ? [] : [...omissions, ""];
  return [head, "", ...omissionLines, findingsSection, "", batchSections.join("\n\n")].join("\n");
}
