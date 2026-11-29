import fs from "node:fs/promises";
import path from "node:path";

import { runGit } from "./git-invocation.js";

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

type WorktreeSide = "staged" | "unstaged" | "both";

interface DiffBase {
  readonly revision: string;
  readonly name: string;
}

const UNSTAGED_LABEL = "[unstaged: worktree against index]";

function stagedLabel(base: DiffBase): string {
  return `[staged: index against ${base.name}]`;
}

export const MAX_PREFLIGHT_GIT_INVOCATIONS = 500;
export const MAX_PREFLIGHT_FILE_READS = 400;
export const MAX_PREFLIGHT_READ_BYTES = 64 * 1024 * 1024;

export interface PreflightBudget {
  readonly gitLimit: number;
  readonly fileReadLimit: number;
  readonly readByteLimit: number;
  gitInvocations: number;
  referenceQueries: number;
  fileReads: number;
  readBytes: number;
  groupScans: number;
  omissions: string[];
}

export function preflightBudget(
  gitLimit: number = MAX_PREFLIGHT_GIT_INVOCATIONS,
  fileReadLimit: number = MAX_PREFLIGHT_FILE_READS,
  readByteLimit: number = MAX_PREFLIGHT_READ_BYTES,
): PreflightBudget {
  return {
    gitLimit,
    fileReadLimit,
    readByteLimit,
    gitInvocations: 0,
    referenceQueries: 0,
    fileReads: 0,
    readBytes: 0,
    groupScans: 0,
    omissions: [],
  };
}

export function withOmissions(text: string, omissions: readonly string[]): string {
  return omissions.length === 0 ? text : [text, ...omissions].join("\n");
}

async function countedGit(
  budget: PreflightBudget,
  cwd: string,
  args: readonly string[],
): Promise<string | null> {
  if (budget.gitInvocations >= budget.gitLimit) return null;
  budget.gitInvocations += 1;
  return runGit(cwd, args);
}

async function diffBase(cwd: string, budget: PreflightBudget): Promise<DiffBase | null> {
  let head: string | null;
  try {
    head = await countedGit(budget, cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  } catch {
    head = "";
  }
  if (head === null) return null;
  if (head !== "") return { revision: "HEAD", name: "HEAD" };
  const emptyTree = await countedGit(budget, cwd, ["hash-object", "-t", "tree", "/dev/null"]);
  if (emptyTree === null) return null;
  return { revision: emptyTree.trim(), name: "the empty tree (no commit yet)" };
}

async function stagedPatch(
  cwd: string,
  base: DiffBase,
  file: string,
  budget: PreflightBudget,
): Promise<string | null> {
  const diff = await countedGit(budget, cwd, ["diff", ...DIFF_FLAGS, "--cached", base.revision, "--", file]);
  return diff === "" || diff === null ? null : `${stagedLabel(base)}\n${diff}`;
}

async function unstagedDiff(cwd: string, file: string, budget: PreflightBudget): Promise<string | null> {
  const diff = await countedGit(budget, cwd, ["diff", ...DIFF_FLAGS, "--", file]);
  return diff === "" || diff === null ? null : diff;
}

export const MAX_CONTENT_BYTES = 1024 * 1024;
const EXCLUDED_BINARY = "binary";
const EXCLUDED_TOO_LARGE = "too large";

export type BoundedFileRead =
  | { kind: "missing" }
  | { kind: "content"; content: string }
  | { kind: "rejected"; reason: string };

function missingOrUnreadable(error: unknown): BoundedFileRead {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return { kind: "missing" };
  return { kind: "rejected", reason: `unreadable: ${code ?? "unknown"}` };
}

function escapes(root: string, resolved: string): boolean {
  const relative = path.relative(root, resolved);
  return relative === "" || relative.startsWith("..") || path.isAbsolute(relative);
}

export async function boundedCheckoutRead(
  root: string,
  file: string,
  maxBytes: number,
): Promise<BoundedFileRead> {
  const candidate = path.resolve(root, file);
  if (escapes(root, candidate)) return { kind: "rejected", reason: "outside checkout" };
  let resolved: string;
  let realRoot: string;
  try {
    resolved = await fs.realpath(candidate);
    realRoot = await fs.realpath(root);
  } catch (error) {
    return missingOrUnreadable(error);
  }
  if (escapes(realRoot, resolved)) return { kind: "rejected", reason: "outside checkout" };
  let stats;
  try {
    stats = await fs.stat(resolved);
  } catch (error) {
    return missingOrUnreadable(error);
  }
  if (!stats.isFile()) return { kind: "rejected", reason: "not a regular file" };
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(resolved, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  } catch (error) {
    return missingOrUnreadable(error);
  }
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let total = 0;
    while (total <= maxBytes) {
      const { bytesRead } = await handle.read(buffer, total, maxBytes + 1 - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total > maxBytes) return { kind: "rejected", reason: EXCLUDED_TOO_LARGE };
    return { kind: "content", content: buffer.subarray(0, total).toString("utf8") };
  } catch (error) {
    return missingOrUnreadable(error);
  } finally {
    await handle.close().catch(() => {});
  }
}

export interface ReviewInput {
  readonly path: string;
  readonly status: "staged" | "unstaged" | "untracked" | "deleted" | "both";
  readonly patch: string | null;
  readonly content: string | null;
  readonly contentRead?: boolean;
  readonly excluded: string | null;
}

export interface ReviewSelection {
  readonly inputs: readonly ReviewInput[];
  readonly topLevel: string;
}

async function topLevel(cwd: string, budget: PreflightBudget): Promise<string | null> {
  try {
    const output = await countedGit(budget, cwd, ["rev-parse", "--show-toplevel"]);
    return output === null ? null : output.trim();
  } catch {
    return null;
  }
}

function sideOf(code: string): WorktreeSide {
  if (code[0] === " ") return "unstaged";
  return code[1] === " " ? "staged" : "both";
}

const STATUS_ARGS = ["status", "--porcelain=v1", "-z", "--untracked-files=no"] as const;

async function assertReviewableWorkTree(cwd: string): Promise<void> {
  let inside: string;
  try {
    inside = (await runGit(cwd, ["rev-parse", "--is-inside-work-tree"])).trim();
  } catch {
    throw new Error(`${cwd} is not a Git repository`);
  }
  if (inside !== "true") {
    throw new Error(`${cwd} is not a work tree of a Git repository`);
  }
  try {
    await runGit(cwd, STATUS_ARGS);
  } catch (error) {
    throw new Error(`Constrained Git status failed in ${cwd}: ${(error as Error).message}`);
  }
}

async function changedTrackedPaths(
  cwd: string,
  budget: PreflightBudget,
): Promise<Map<string, WorktreeSide> | null> {
  const output = await countedGit(budget, cwd, STATUS_ARGS);
  if (output === null) return null;
  const changed = new Map<string, WorktreeSide>();
  const fields = output.split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field === undefined || field === "") continue;
    const code = field.slice(0, 2);
    if (code[0] === "R" || code[0] === "C") {
      const source = fields[index + 1];
      if (source === undefined) throw new Error(`Malformed git status entry: ${field}`);
      changed.set(source, "staged");
      index += 1;
    }
    changed.set(field.slice(3), sideOf(code));
  }
  return changed;
}

async function untrackedPaths(cwd: string, budget: PreflightBudget): Promise<string[]> {
  const output = await countedGit(budget, cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (output === null) return [];
  return output
    .split("\0")
    .filter((file): file is string => file !== "");
}

const NOT_READ_FILE_BUDGET = "not read: preflight file budget reached";
const NOT_READ_BYTE_BUDGET = "not read: preflight read-byte budget reached";

const CONTENT_CONSUMER_BASENAMES = new Set(["package.json", "makefile", "pyproject.toml", "setup.cfg"]);

function retainedContent(file: string, content: string | null): string | null {
  if (content === null) return null;
  const name = (file.split("/").pop() ?? file).toLowerCase();
  return CONTENT_CONSUMER_BASENAMES.has(name) ? content : null;
}

type BudgetedRead =
  | { readonly kind: "read"; readonly content: string | null; readonly excluded: string | null }
  | { readonly kind: "skipped"; readonly trip: "file" | "bytes"; readonly excluded: string };

async function fileSize(root: string, file: string): Promise<number | null> {
  try {
    const stats = await fs.stat(path.resolve(root, file));
    return stats.isFile() ? stats.size : null;
  } catch {
    return null;
  }
}

async function budgetedWorkingTreeContent(
  root: string,
  file: string,
  budget: PreflightBudget,
  totalPaths: number,
): Promise<BudgetedRead> {
  if (budget.fileReads >= budget.fileReadLimit) {
    budget.omissions.push(
      `Preflight budget reached: file reads covered ${budget.fileReads} of ${totalPaths} changed paths.`,
    );
    return { kind: "skipped", trip: "file", excluded: NOT_READ_FILE_BUDGET };
  }
  const size = await fileSize(root, file);
  if (size !== null && budget.readBytes + size > budget.readByteLimit) {
    budget.omissions.push(
      `Preflight budget reached: the read-byte budget stopped content reads after ${budget.fileReads} of ${totalPaths} changed paths.`,
    );
    return { kind: "skipped", trip: "bytes", excluded: NOT_READ_BYTE_BUDGET };
  }
  budget.fileReads += 1;
  const result = await boundedCheckoutRead(root, file, MAX_CONTENT_BYTES);
  if (result.kind === "content") {
    budget.readBytes += Buffer.byteLength(result.content);
  } else if (result.kind === "rejected" && result.reason === EXCLUDED_TOO_LARGE) {
    budget.readBytes += MAX_CONTENT_BYTES + 1;
  }
  if (result.kind === "missing") return { kind: "read", content: null, excluded: null };
  if (result.kind === "rejected") return { kind: "read", content: null, excluded: result.reason };
  if (result.content.includes("\0")) return { kind: "read", content: null, excluded: EXCLUDED_BINARY };
  return { kind: "read", content: result.content, excluded: null };
}

export async function selectChanges(
  cwd: string,
  budget: PreflightBudget = preflightBudget(),
  signal?: AbortSignal,
): Promise<ReviewSelection> {
  if (signal?.aborted) {
    budget.omissions.push("Review cancelled: the caller aborted the request; selection covered 0 changed paths.");
    return { inputs: [], topLevel: cwd };
  }
  await assertReviewableWorkTree(cwd);
  const root = await topLevel(cwd, budget);
  if (root === null) {
    throw new Error(`${cwd} is not a Git repository`);
  }
  const inputs: ReviewInput[] = [];
  let base: DiffBase | null = null;
  const tracked = await changedTrackedPaths(root, budget);
  const untracked = await untrackedPaths(root, budget);
  const sortedTracked = tracked === null ? [] : [...tracked].sort(([a], [b]) => a.localeCompare(b));
  const totalPaths = sortedTracked.length + untracked.length;
  let covered = 0;
  let tripped = tracked === null;
  let readTrip: "file" | "bytes" | null = null;
  const notReadExclusion = () => (readTrip === "bytes" ? NOT_READ_BYTE_BUDGET : NOT_READ_FILE_BUDGET);
  for (const [file, side] of sortedTracked) {
    if (signal?.aborted) {
      budget.omissions.push(
        `Review cancelled: the caller aborted the request; selection covered ${covered} of ${totalPaths} changed paths.`,
      );
      break;
    }
    if (budget.gitInvocations >= budget.gitLimit) {
      tripped = true;
      break;
    }
    const read = await budgetedWorkingTreeContent(root, file, budget, totalPaths);
    if (read.kind === "skipped") {
      readTrip = read.trip;
      break;
    }
    const { content, excluded } = read;
    if (excluded !== null) {
      inputs.push({ path: file, status: side, patch: null, content: null, excluded });
      covered += 1;
      continue;
    }
    let patch: string | null = null;
    if (side === "unstaged") {
      patch = await unstagedDiff(root, file, budget);
    } else {
      base ??= await diffBase(root, budget);
      if (base === null) {
        tripped = true;
        break;
      }
      if (side === "staged") {
        patch = await stagedPatch(root, base, file, budget);
      } else {
        const staged = await stagedPatch(root, base, file, budget);
        const unstaged = await unstagedDiff(root, file, budget);
        const sections = [
          ...(staged === null ? [] : [staged]),
          ...(unstaged === null ? [] : [`${UNSTAGED_LABEL}\n${unstaged}`]),
        ];
        patch = sections.length > 0 ? sections.join("\n") : null;
      }
    }
    inputs.push({
      path: file,
      status: content === null ? "deleted" : side,
      patch,
      content: retainedContent(file, content),
      excluded,
    });
    covered += 1;
  }
  if (readTrip !== null) {
    for (const [remaining, remainingSide] of sortedTracked.slice(covered)) {
      inputs.push({ path: remaining, status: remainingSide, patch: null, content: null, excluded: notReadExclusion() });
    }
  } else if (tripped) {
    budget.omissions.push(
      `Preflight budget reached: selection covered ${covered} of ${totalPaths} changed paths.`,
    );
    for (const [remaining, remainingSide] of sortedTracked.slice(covered)) {
      inputs.push({ path: remaining, status: remainingSide, patch: null, content: null, excluded: null });
    }
  }
  for (const file of untracked.sort((a, b) => a.localeCompare(b))) {
    if (signal?.aborted) {
      budget.omissions.push(
        `Review cancelled: the caller aborted the request; selection covered ${inputs.length} changed paths before the untracked paths.`,
      );
      break;
    }
    if (readTrip !== null) {
      inputs.push({ path: file, status: "untracked", patch: null, content: null, excluded: notReadExclusion() });
      continue;
    }
    const read = await budgetedWorkingTreeContent(root, file, budget, totalPaths);
    if (read.kind === "skipped") {
      readTrip = read.trip;
      inputs.push({ path: file, status: "untracked", patch: null, content: null, excluded: read.excluded });
      continue;
    }
    inputs.push({
      path: file,
      status: "untracked",
      patch: null,
      content: retainedContent(file, read.content),
      contentRead: read.content !== null,
      excluded: read.excluded,
    });
  }
  return { inputs, topLevel: root };
}
