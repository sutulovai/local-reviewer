import { cites } from "./report-shape.js";

export interface AddedComment {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

export const SLASH_COMMENT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".java",
  ".kt",
  ".go",
  ".rs",
  ".c",
  ".h",
  ".cpp",
  ".cs",
  ".swift",
  ".scala",
]);

export const HASH_COMMENT_EXTENSIONS = new Set([".py", ".rb", ".sh", ".bash", ".yml", ".yaml", ".toml", ".tf", ".sql", ".properties"]);

const SLASH_COMMENT_LINE = /^(?:\/\/|\/\*|\*)/;

const HASH_COMMENT_LINE = /^#/;

function commentLinePattern(path: string): RegExp | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.toLowerCase() === "dockerfile") return HASH_COMMENT_LINE;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = name.slice(dot).toLowerCase();
  if (SLASH_COMMENT_EXTENSIONS.has(extension)) return SLASH_COMMENT_LINE;
  if (HASH_COMMENT_EXTENSIONS.has(extension)) return HASH_COMMENT_LINE;
  return null;
}

export function addedCommentLocations(path: string, patch: string): readonly AddedComment[] {
  const pattern = commentLinePattern(path);
  if (pattern === null) return [];
  const comments: AddedComment[] = [];
  let line = 0;
  let inUnsupportedHunk = false;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("@@@")) {
      inUnsupportedHunk = true;
      continue;
    }
    if (raw.startsWith("@@")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      const start = header?.[1];
      if (start !== undefined) line = Number.parseInt(start, 10);
      inUnsupportedHunk = false;
      continue;
    }
    if (inUnsupportedHunk) continue;
    if (raw.startsWith("+++") || raw.startsWith("\\")) continue;
    if (raw.startsWith("+")) {
      const content = raw.slice(1).trim();
      if (line > 0 && pattern.test(content)) comments.push({ path, line, text: content });
      line += 1;
      continue;
    }
    if (raw.startsWith("-")) continue;
    line += 1;
  }
  return comments;
}

const LIMIT_STATEMENT =
  /\b(?:limitations?|limits?|known issue|at most|maximum|max|ceiling|cap|only (?:handles?|supports?|covers?|processes?)|not (?:yet )?(?:supported|handled)|does not (?:handle|support|cover)|doesn't (?:handle|support|cover)|approximat\w+|simplif\w+|placeholder|revisit\w+)\b/i;

const TIE_WORD = /\b(?:until|once|when|after|beyond|above|if|unless|before|exceeds?)\b/i;

const REVISIT_CONDITION = /\d|\b(?:threshold|quota|deadline|version|release|date|event|milestone|migration|rollout|exceeds?)\b/i;

export function candidateLimitComments(comments: readonly AddedComment[]): readonly AddedComment[] {
  return comments.filter(
    (comment) =>
      LIMIT_STATEMENT.test(comment.text) && TIE_WORD.test(comment.text) && REVISIT_CONDITION.test(comment.text),
  );
}

export function unaddressedComments(report: string, comments: readonly AddedComment[]): readonly AddedComment[] {
  return comments.filter((comment) => !cites(report, comment.path, comment.line));
}
