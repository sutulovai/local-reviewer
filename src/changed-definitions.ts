import { HASH_COMMENT_EXTENSIONS, SLASH_COMMENT_EXTENSIONS } from "./comment-lines.js";
import { runGit } from "./git-invocation.js";
import type { PreflightBudget } from "./review-selection.js";
import { cites } from "./report-shape.js";

export const MAX_REFERENCES_PER_DEFINITION = 20;

export const MAX_REFERENCE_QUERIES = 300;

const PROSE_EXTENSIONS = [".md", ".mdx", ".txt", ".rst"];

const PROSE_PATHSPECS = PROSE_EXTENSIONS.map((extension) => `:(exclude)*${extension}`);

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
  readonly allReferences?: readonly DefinitionReference[];
  readonly searchIncomplete?: boolean;
}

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
  return SLASH_COMMENT_EXTENSIONS.has(extension) || HASH_COMMENT_EXTENSIONS.has(extension);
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
  let inUnsupportedHunk = false;
  const record = (definition: ChangedDefinition): void => {
    if (definition.line <= 0) return;
    const key = `${definition.name}:${definition.line}`;
    if (!recorded.has(key)) recorded.set(key, definition);
  };
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("@@@")) {
      inUnsupportedHunk = true;
      continue;
    }
    if (raw.startsWith("@@")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      const start = header?.[1];
      if (start !== undefined) {
        line = Number.parseInt(start, 10);
        current = null;
      }
      inUnsupportedHunk = false;
      continue;
    }
    if (inUnsupportedHunk) continue;
    if (raw.startsWith("+++") || raw.startsWith("\\")) continue;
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

export function isSkippedPath(path: string): boolean {
  const segments = path.split("/");
  return segments.includes("node_modules") || segments.includes("dist");
}

export function isProsePath(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return PROSE_EXTENSIONS.includes(name.slice(dot).toLowerCase());
}

interface ReferenceSearch {
  readonly references: readonly DefinitionReference[];
  readonly incomplete: boolean;
}

function gitNoMatches(error: unknown): boolean {
  return (error as { code?: unknown }).code === 1;
}

async function grepReferences(directory: string, name: string): Promise<ReferenceSearch> {
  let stdout: string;
  try {
    stdout = await runGit(
      directory,
      ["grep", "--untracked", "-I", "-n", "-w", "-F", "-e", name, "--", ".", ...PROSE_PATHSPECS],
    );
  } catch (error) {
    if (gitNoMatches(error)) return { references: [], incomplete: false };
    return { references: [], incomplete: true };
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
  return { references, incomplete: false };
}

export async function definitionReferences(
  directory: string,
  definitions: readonly ChangedDefinition[],
  budget?: PreflightBudget,
  signal?: AbortSignal,
): Promise<readonly TracedDefinition[]> {
  const totalDistinctNames = new Set(definitions.map((definition) => definition.name)).size;
  const changedPaths = new Set(definitions.map((definition) => definition.path));
  const byName = new Map<string, ReferenceSearch>();
  const traced: TracedDefinition[] = [];
  const failedNames: string[] = [];
  let searchedCount = 0;
  let tripped = false;
  let abortTripped = false;
  for (const definition of definitions) {
    let found = byName.get(definition.name);
    if (found === undefined) {
      if (signal?.aborted) {
        abortTripped = true;
        found = { references: [], incomplete: false };
      } else if (budget === undefined) {
        found = await grepReferences(directory, definition.name);
      } else if (searchedCount < MAX_REFERENCE_QUERIES && budget.gitInvocations < budget.gitLimit) {
        budget.gitInvocations += 1;
        budget.referenceQueries += 1;
        searchedCount += 1;
        found = await grepReferences(directory, definition.name);
      } else {
        found = { references: [], incomplete: false };
        tripped = true;
      }
      byName.set(definition.name, found);
      if (found.incomplete) failedNames.push(definition.name);
    }
    const kept = found.references.filter(
      (reference) => reference.path !== definition.path || reference.line !== definition.line,
    );
    if (kept.length > MAX_REFERENCES_PER_DEFINITION) {
      const prioritized = [
        ...kept.filter((reference) => changedPaths.has(reference.path)),
        ...kept.filter((reference) => !changedPaths.has(reference.path)),
      ].slice(0, MAX_REFERENCES_PER_DEFINITION);
      traced.push({
        definition,
        references: prioritized,
        allReferences: kept,
        ...(found.incomplete ? { searchIncomplete: true } : {}),
      });
      continue;
    }
    traced.push({
      definition,
      references: kept,
      ...(found.incomplete ? { searchIncomplete: true } : {}),
    });
  }
  if (budget !== undefined && failedNames.length > 0) {
    budget.omissions.push(
      `Reference search incomplete: git search failed for ${failedNames.length} of ${totalDistinctNames} changed definition name(s): ${failedNames.join(", ")}.`,
    );
  }
  if (budget !== undefined && tripped) {
    budget.omissions.push(
      `Preflight budget reached: reference search covered ${searchedCount} of ${totalDistinctNames} changed definitions.`,
    );
  }
  if (budget !== undefined && abortTripped) {
    budget.omissions.push(
      `Review cancelled: the caller aborted the request; reference search covered ${searchedCount} of ${totalDistinctNames} changed definitions.`,
    );
  }
  return traced;
}

export function untracedDefinitions(
  report: string,
  traced: readonly TracedDefinition[],
): readonly TracedDefinition[] {
  return traced
    .map((entry) => ({
      ...entry,
      references: (entry.allReferences ?? entry.references).filter(
        (reference) => !cites(report, reference.path, reference.line),
      ),
    }))
    .filter((entry) => entry.references.length > 0);
}
