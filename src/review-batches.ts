import type { TracedDefinition } from "./changed-definitions.js";
import {
  NOT_FINDINGS_HEADING_TEXT,
  NOT_VERIFIED_HEADING_TEXT,
  batchReportParts,
  findingCitation,
} from "./report-shape.js";
import type { ReviewInput } from "./review-selection.js";

export const MAX_CONCURRENT_BATCHES = 3;

export function batchConcurrency(env: Partial<Record<string, string>> = process.env): number {
  const raw = env.LOCAL_REVIEWER_BATCH_CONCURRENCY;
  if (raw === undefined) return MAX_CONCURRENT_BATCHES;
  const parsed = Number.parseInt(raw, 10);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_CONCURRENT_BATCHES
    ? parsed
    : MAX_CONCURRENT_BATCHES;
}

export const ASK_BATCH_THRESHOLD = 5;

export const UNATTENDED_BATCHES_INSTRUCTION =
  'When no user can answer, because the session runs unattended, call this tool again with batches set to "all" and say in your reply that the choice was made for that reason.';

export type RequestedBatches = number | "all";

export function batchesInput(input: unknown): RequestedBatches | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const batches = (input as { batches?: unknown }).batches;
  if (batches === "all") return "all";
  if (typeof batches === "number" && Number.isInteger(batches) && batches >= 1) return batches;
  return undefined;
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
  const minutes = Math.ceil(batches.length / concurrency) * 10;
  return {
    content: [
      coverage,
      "",
      `The review would run ${batches.length} batches:`,
      ...batches.map((batch) => `- ${batch.name}`),
      "",
      `Worst-case time: about ${minutes} minutes (ten minutes per batch, ${batches.length} batches, ${concurrency} running at once).`,
      "",
      "How many batches should the review run, or should it run all of them?",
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

export interface BatchOutcome {
  readonly name: string;
  readonly paths: readonly string[];
  readonly report: string | null;
  readonly deferred?: boolean;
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

function componentsOf(paths: readonly string[], traced: readonly TracedDefinition[]): string[][] {
  const parent = new Map<string, string>();
  for (const path of paths) parent.set(path, path);
  const find = (path: string): string => {
    const root = parent.get(path);
    if (root === undefined || root === path) return root ?? path;
    const top = find(root);
    parent.set(path, top);
    return top;
  };
  const candidates = new Set(paths);
  for (const entry of traced) {
    const defined = entry.definition.path;
    if (!candidates.has(defined)) continue;
    for (const reference of entry.references) {
      if (reference.path === defined || !candidates.has(reference.path)) continue;
      const a = find(defined);
      const b = find(reference.path);
      if (a !== b) parent.set(a, b);
    }
  }
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const root = find(path);
    const members = groups.get(root) ?? [];
    members.push(path);
    groups.set(root, members);
  }
  return [...groups.values()];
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

function entryPointsOf(
  paths: readonly string[],
  traced: readonly TracedDefinition[],
  changedPaths: ReadonlySet<string>,
): readonly string[] {
  const members = new Set(paths);
  const names = new Set<string>();
  for (const entry of traced) {
    if (!members.has(entry.definition.path)) continue;
    if (entry.references.some((reference) => !changedPaths.has(reference.path))) names.add(entry.definition.name);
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
  traced: readonly TracedDefinition[],
  batchOfPath: ReadonlyMap<string, number>,
  patchText: ReadonlyMap<string, string>,
  budget: number,
): readonly ContextPatch[] {
  const members = new Set(paths);
  const needed = new Map<string, string>();
  for (const entry of traced) {
    const defined = entry.definition.path;
    if (members.has(defined)) continue;
    if (batchOfPath.get(defined) === undefined) continue;
    if (!entry.references.some((reference) => members.has(reference.path))) continue;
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
  const pieces = componentsOf(paths, traced).flatMap((component) => splitGroup(component, patchChars, limit));
  const named = mergeSmallGroups(pieces, patchChars, limit).map((group) => ({
    paths: group,
    entryPoints: entryPointsOf(group, traced, changedPaths),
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
    const context = buildContext(group.paths, traced, batchOfPath, patchText, limit - included);
    return {
      name: names[index] ?? "",
      inputs: candidates.filter((input) => group.paths.includes(input.path)),
      context,
      omitted,
    };
  });
  return { batches };
}

export function mergeBatchResults(outcomes: readonly BatchOutcome[]): string {
  const findingLines: string[] = [];
  const batchSections: string[] = [];
  const seenCitations = new Set<string>();
  let nextNumber = 0;
  let verdict = "";
  for (const outcome of outcomes) {
    if (outcome.report === null || outcome.report.trim() === "") {
      const reason =
        outcome.deferred === true
          ? "Not reviewed: the requested batch count stopped before this batch."
          : "Not reviewed: the review of this batch timed out or returned no report.";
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
    if (verdict === "" && parts.verdict !== "") verdict = parts.verdict;
    const seenBefore = new Set(seenCitations);
    for (const finding of parts.findings) {
      const citation = findingCitation(finding.text);
      if (citation !== null) {
        if (seenBefore.has(citation)) continue;
        seenCitations.add(citation);
      }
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
  const head = verdict !== "" ? verdict : `The review ran in ${attempted} batches; the findings follow.`;
  const findingsSection = ["## Findings", "", ...(findingLines.length > 0 ? findingLines : ["None."])].join("\n");
  return [head, "", findingsSection, "", batchSections.join("\n\n")].join("\n");
}
