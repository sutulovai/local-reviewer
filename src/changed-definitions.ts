import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

export const MAX_REFERENCES_PER_DEFINITION = 20;

export interface ChangedDefinition {
  readonly path: string;
  readonly name: string;
  readonly line: number;
}

export interface DefinitionReference {
  readonly path: string;
  readonly line: number;
}

export interface TracedDefinition {
  readonly definition: ChangedDefinition;
  readonly references: readonly DefinitionReference[];
}

const SLASH_CODE_EXTENSIONS = new Set([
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

const HASH_CODE_EXTENSIONS = new Set([".py", ".rb", ".sh", ".bash", ".yml", ".yaml", ".toml", ".tf", ".sql", ".properties"]);

const IDENTIFIER = "[A-Za-z_$][\\w$]*";

const MODIFIER =
  "(?:export|default|abstract|declare|public|private|protected|static|final|override|synchronized|internal|open|suspend|async|pub|sealed|data|unsafe|extern)";

const METHOD_KEYWORDS =
  "if|for|while|switch|catch|foreach|return|else|do|new|function|def|class|interface|type|typealias|fun|func|fn|let|const|var|enum|struct|impl|trait|mod|namespace|using|package|import|from|end|begin";

const DEFINITION_PATTERNS: readonly RegExp[] = [
  new RegExp(`^(?:${MODIFIER}\\s+)*function\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)*class\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)*interface\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)?(?:const|let|var)\\s+(${IDENTIFIER})\\s*=`),
  new RegExp(`^(?:${MODIFIER}\\s+)?type\\s+(${IDENTIFIER})\\s*=`),
  new RegExp(`^(?:${MODIFIER}\\s+)?typealias\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)?(?:async\\s+)?def\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)?fun\\s+(${IDENTIFIER})`),
  new RegExp(`^(?:${MODIFIER}\\s+)?fn\\s+(${IDENTIFIER})`),
  new RegExp(`^func\\s+(?:\\([^)]*\\)\\s+)?(${IDENTIFIER})`),
  new RegExp(
    `^(?:${MODIFIER}\\s+)*(?:[\\w$]+(?:<[^>(]*>)?(?:\\[\\])?\\s+)?(?!${METHOD_KEYWORDS}\\b)(${IDENTIFIER})\\s*\\([^)]*\\)\\s*\\{`,
  ),
];

function isRecognizedCode(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.toLowerCase() === "dockerfile") return true;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  const extension = name.slice(dot).toLowerCase();
  return SLASH_CODE_EXTENSIONS.has(extension) || HASH_CODE_EXTENSIONS.has(extension);
}

function definitionName(content: string): string | null {
  for (const pattern of DEFINITION_PATTERNS) {
    const match = pattern.exec(content);
    if (match !== null) return match[1] ?? null;
  }
  return null;
}

export function changedDefinitionLocations(path: string, patch: string): readonly ChangedDefinition[] {
  if (!isRecognizedCode(path)) return [];
  const recorded = new Map<string, ChangedDefinition>();
  let current: ChangedDefinition | null = null;
  let line = 0;
  const record = (definition: ChangedDefinition): void => {
    if (definition.line <= 0) return;
    const key = `${definition.name}:${definition.line}`;
    if (!recorded.has(key)) recorded.set(key, definition);
  };
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("@@") || raw.startsWith("\\")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      const start = header?.[1];
      if (start !== undefined) {
        line = Number.parseInt(start, 10);
        current = null;
      }
      continue;
    }
    if (raw.startsWith("+")) {
      const name = definitionName(raw.slice(1).trim());
      if (name !== null) {
        current = { path, name, line };
        record(current);
      } else if (current !== null) {
        record(current);
      }
      line += 1;
      continue;
    }
    if (raw.startsWith("-")) {
      const name = definitionName(raw.slice(1).trim());
      if (name !== null) {
        current = { path, name, line };
        record(current);
      } else if (current !== null) {
        record(current);
      }
      continue;
    }
    const name = definitionName(raw.trim());
    if (name !== null) current = { path, name, line };
    line += 1;
  }
  return [...recorded.values()];
}

function isSkippedPath(path: string): boolean {
  const segments = path.split("/");
  return segments.includes("node_modules") || segments.includes("dist");
}

async function grepReferences(directory: string, name: string): Promise<readonly DefinitionReference[]> {
  let stdout: string;
  try {
    ({ stdout } = await run(
      "git",
      ["--no-optional-locks", "grep", "--untracked", "-I", "-n", "-w", "-F", "--", name],
      { cwd: directory, env: GIT_ENV, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    ));
  } catch (error) {
    if ((error as NodeJS.ErrnoException & { stderr?: string }).stderr === "") return [];
    throw error;
  }
  const references: DefinitionReference[] = [];
  for (const raw of stdout.split("\n")) {
    if (raw === "") continue;
    const pathEnd = raw.indexOf(":");
    if (pathEnd < 0) continue;
    const path = raw.slice(0, pathEnd);
    const remainder = raw.slice(pathEnd + 1);
    const lineEnd = remainder.indexOf(":");
    if (lineEnd < 0) continue;
    const line = Number.parseInt(remainder.slice(0, lineEnd), 10);
    if (!Number.isInteger(line) || isSkippedPath(path)) continue;
    references.push({ path, line });
  }
  return references;
}

export async function definitionReferences(
  directory: string,
  definitions: readonly ChangedDefinition[],
): Promise<readonly TracedDefinition[]> {
  const byName = new Map<string, readonly DefinitionReference[]>();
  const traced: TracedDefinition[] = [];
  for (const definition of definitions) {
    let found = byName.get(definition.name);
    if (found === undefined) {
      found = await grepReferences(directory, definition.name);
      byName.set(definition.name, found);
    }
    const references = found
      .filter((reference) => reference.path !== definition.path || reference.line !== definition.line)
      .slice(0, MAX_REFERENCES_PER_DEFINITION);
    traced.push({ definition, references });
  }
  return traced;
}

export function untracedDefinitions(
  report: string,
  traced: readonly TracedDefinition[],
): readonly TracedDefinition[] {
  return traced
    .map((entry) => ({
      definition: entry.definition,
      references: entry.references.filter((reference) => !report.includes(`${reference.path}:${reference.line}`)),
    }))
    .filter((entry) => entry.references.length > 0);
}
