export interface AddedComment {
  readonly path: string;
  readonly line: number;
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
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("@@") || raw.startsWith("\\")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      const start = header?.[1];
      if (start !== undefined) line = Number.parseInt(start, 10);
      continue;
    }
    if (raw.startsWith("+")) {
      const content = raw.slice(1).trim();
      if (line > 0 && pattern.test(content)) comments.push({ path, line });
      line += 1;
      continue;
    }
    if (raw.startsWith("-")) continue;
    line += 1;
  }
  return comments;
}

export function unaddressedComments(report: string, comments: readonly AddedComment[]): readonly AddedComment[] {
  return comments.filter((comment) => !report.includes(`${comment.path}:${comment.line}`));
}
