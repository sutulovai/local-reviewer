
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

type WorktreeSide = "staged" | "unstaged" | "both";

const MAX_CONTENT_BYTES = 1024 * 1024;
const EXCLUDED_BINARY = "binary";
const EXCLUDED_TOO_LARGE = "too large";

export interface ReviewInput {
  readonly path: string;
  readonly status: "staged" | "unstaged" | "untracked" | "deleted" | "both";
  readonly patch: string | null;
  readonly content: string | null;
  readonly excluded: string | null;
}

export interface ReviewSelection {
  readonly inputs: readonly ReviewInput[];
}

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await run("git", ["--no-optional-locks", ...args], {
    cwd,
    env: GIT_ENV,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout;
}

async function isRepository(cwd: string): Promise<boolean> {
  try {
    return (await git(cwd, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  } catch {
    return false;
  }
}

function unquote(field: string): string {
  if (!field.startsWith('"')) return field;
  return JSON.parse(field) as string;
}

function sideOf(code: string): WorktreeSide {
  if (code[0] === " ") return "unstaged";
  return code[1] === " " ? "staged" : "both";
}

async function changedTrackedPaths(cwd: string): Promise<Map<string, WorktreeSide>> {
  const changed = new Map<string, WorktreeSide>();
  const fields = (await git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no"])).split("\0");
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (field === undefined || field === "") continue;
    const code = field.slice(0, 2);
    if (code[0] === "R" || code[0] === "C") {
      const source = fields[index + 1];
      if (source === undefined) throw new Error(`Malformed git status entry: ${field}`);
      changed.set(unquote(source), "staged");
      index += 1;
    }
    changed.set(unquote(field.slice(3)), sideOf(code));
  }
  return changed;
}

async function untrackedPaths(cwd: string): Promise<string[]> {
  const output = await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return output
    .split("\0")
    .filter((file): file is string => file !== "")
    .map(unquote);
}

interface WorkingTreeContent {
  readonly content: string | null;
  readonly excluded: string | null;
}

async function workingTreeContent(cwd: string, file: string): Promise<WorkingTreeContent> {
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(path.join(cwd, file));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { content: null, excluded: null };
    return { content: null, excluded: `unreadable: ${code ?? "unknown"}` };
  }
  if (bytes.includes(0)) return { content: null, excluded: EXCLUDED_BINARY };
  if (bytes.length > MAX_CONTENT_BYTES) return { content: null, excluded: EXCLUDED_TOO_LARGE };
  return { content: bytes.toString("utf8"), excluded: null };
}

export async function selectChanges(cwd: string): Promise<ReviewSelection> {
  if (!(await isRepository(cwd))) {
    throw new Error(`${cwd} is not a Git repository`);
  }
  const inputs: ReviewInput[] = [];
  const tracked = await changedTrackedPaths(cwd);
  for (const [file, side] of [...tracked].sort(([a], [b]) => a.localeCompare(b))) {
    const { content, excluded } = await workingTreeContent(cwd, file);
    if (excluded !== null) {
      inputs.push({ path: file, status: side, patch: null, content: null, excluded });
      continue;
    }
    const patch = await git(cwd, [
      "diff",
      ...DIFF_FLAGS,
      ...(side === "staged" ? ["--cached"] : side === "both" ? ["HEAD"] : []),
      "--",
      file,
    ]);
    inputs.push({
      path: file,
      status: content === null ? "deleted" : side,
      patch: patch === "" ? null : patch,
      content,
      excluded,
    });
  }
  const untracked = (await untrackedPaths(cwd)).sort((a, b) => a.localeCompare(b));
  for (const file of untracked) {
    const { content, excluded } = await workingTreeContent(cwd, file);
    inputs.push({ path: file, status: "untracked", patch: null, content, excluded });
  }
  return { inputs };
}
