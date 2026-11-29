import fs from "node:fs/promises";
import path from "node:path";
import { boundedCheckoutRead, MAX_CONTENT_BYTES } from "./review-selection.js";
import type { ReviewInput } from "./review-selection.js";

export interface ProjectCommandFact {
  readonly command: string;
  readonly where: string;
}

export interface ProjectCommandFacts {
  readonly commands: readonly ProjectCommandFact[];
  readonly configFiles: readonly string[];
}

const BUILD_BASENAMES = new Set([
  "package.json",
  "makefile",
  "pyproject.toml",
  "setup.cfg",
  "go.mod",
  "cargo.toml",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
]);

function basename(file: string): string {
  return (file.split("/").pop() ?? file).toLowerCase();
}

function isBuildOrConfigFile(file: string): boolean {
  const base = basename(file);
  return (
    BUILD_BASENAMES.has(base) ||
    base.startsWith("tsconfig") ||
    /config/.test(base) ||
    /(^|\.)[a-z0-9]*rc(\.|$)/.test(base)
  );
}

function npmScripts(file: string, content: string): readonly ProjectCommandFact[] {
  let parsed: { scripts?: Record<string, unknown> };
  try {
    parsed = JSON.parse(content) as { scripts?: Record<string, unknown> };
  } catch {
    return [];
  }
  return Object.keys(parsed.scripts ?? {})
    .filter((name) => name !== "")
    .map((name) => ({ command: `npm run ${name}`, where: `${file} scripts` }));
}

function makeTargets(content: string): readonly string[] {
  const targets = new Set<string>();
  for (const line of content.split("\n")) {
    if (/^[A-Za-z0-9][A-Za-z0-9_.-]*\s*::?=/.test(line)) continue;
    const target = line.match(/^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:/);
    if (target?.[1] !== undefined) targets.add(target[1]);
  }
  return [...targets];
}

interface NamedEntry {
  readonly name: string;
  readonly section: string;
}

function pyprojectScripts(content: string): readonly NamedEntry[] {
  const entries: NamedEntry[] = [];
  let section: string | null = null;
  for (const line of content.split("\n")) {
    const header = line.match(/^\[([^\]]+)\]\s*$/);
    if (header?.[1] !== undefined) {
      const name = header[1];
      section = name === "project.scripts" || /^tool\.[^.]+\.scripts$/.test(name) ? name : null;
      continue;
    }
    const entry = line.match(/^([A-Za-z0-9_.-]+)\s*=/);
    if (section !== null && entry?.[1] !== undefined) entries.push({ name: entry[1], section });
  }
  return entries;
}

function setupCfgScripts(content: string): readonly NamedEntry[] {
  const entries: NamedEntry[] = [];
  let inEntryPoints = false;
  let namesKey: string | null = null;
  for (const line of content.split("\n")) {
    if (/^\[/.test(line)) {
      inEntryPoints = line.trim() === "[options.entry_points]";
      namesKey = null;
      continue;
    }
    if (!inEntryPoints) continue;
    const names = line.match(/^(console_scripts|scripts)\s*=\s*$/);
    if (names?.[1] !== undefined) {
      namesKey = names[1];
      continue;
    }
    if (namesKey !== null && /^\s/.test(line)) {
      const entry = line.trim().match(/^([A-Za-z0-9_.-]+)\s*=/);
      if (entry?.[1] !== undefined) entries.push({ name: entry[1], section: namesKey });
    } else if (line.trim() !== "") {
      namesKey = null;
    }
  }
  return entries;
}

const CHECK_WORDS = new Set([
  "lint",
  "test",
  "build",
  "typecheck",
  "check",
  "validate",
  "verify",
  "format",
  "fmt",
  "migrate",
  "compile",
]);

const NON_CHECK_MARKERS = ["watch", "serve", "dev", "start", "preview"];

function isCheckCommandName(name: string): boolean {
  const lowered = name.toLowerCase();
  if (NON_CHECK_MARKERS.some((marker) => lowered.includes(marker))) return false;
  return lowered.split(/[^a-z0-9]+/).some((token) => CHECK_WORDS.has(token));
}

function commandName(fact: ProjectCommandFact): string {
  if (fact.command.includes("/")) return fact.command.split("/").pop() ?? fact.command;
  const parts = fact.command.split(" ");
  return parts[parts.length - 1] ?? fact.command;
}

function checkCommands(facts: readonly ProjectCommandFact[]): readonly ProjectCommandFact[] {
  return facts.filter((fact) => isCheckCommandName(commandName(fact)));
}

const MAX_PROMPT_CONFIG_FILES = 20;

const PARSED_DEFINITION_BASENAMES = ["package.json", "makefile", "pyproject.toml", "setup.cfg"];

function isDefinitionFile(file: string): boolean {
  return BUILD_BASENAMES.has(basename(file));
}

function toPosix(relative: string): string {
  return relative.split(path.sep).join("/");
}

async function nearestDefinitionDirectory(
  rootDirectory: string,
  file: string,
): Promise<{ directory: string; names: readonly string[] } | null> {
  const absolute = path.resolve(rootDirectory, file);
  const relative = path.relative(rootDirectory, absolute);
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
  if (relative.split(path.sep).includes("node_modules")) return null;
  const realRoot = await fs.realpath(rootDirectory).catch(() => null);
  if (realRoot === null) return null;
  let anchor = path.dirname(absolute);
  for (;;) {
    const realAnchor = await fs.realpath(anchor).catch(() => null);
    if (realAnchor !== null) {
      const contained = path.relative(realRoot, realAnchor);
      if (contained.startsWith("..") || path.isAbsolute(contained)) return null;
      break;
    }
    if (anchor === rootDirectory) return null;
    const parent = path.dirname(anchor);
    if (parent === anchor) return null;
    anchor = parent;
  }
  let current = path.dirname(absolute);
  for (;;) {
    const names = await fs.readdir(current).catch(() => [] as string[]);
    if (names.some((name) => BUILD_BASENAMES.has(name.toLowerCase()))) return { directory: current, names };
    if (current === rootDirectory) return null;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

async function unchangedCommandsFromDirectory(
  rootDirectory: string,
  winner: { directory: string; names: readonly string[] },
  changedPaths: ReadonlySet<string>,
): Promise<readonly ProjectCommandFact[]> {
  const facts: ProjectCommandFact[] = [];
  for (const base of PARSED_DEFINITION_BASENAMES) {
    const name = winner.names.find((entry) => entry.toLowerCase() === base);
    if (name === undefined) continue;
    const file = toPosix(path.relative(rootDirectory, path.join(winner.directory, name)));
    if (changedPaths.has(file)) continue;
    const result = await boundedCheckoutRead(rootDirectory, file, MAX_CONTENT_BYTES);
    if (result.kind !== "content") continue;
    const content = result.content;
    if (base === "package.json") {
      for (const script of checkCommands(npmScripts(file, content))) {
        facts.push({ command: script.command, where: `${file} (unchanged)` });
      }
    }
    if (base === "makefile") {
      for (const target of makeTargets(content)) {
        facts.push(...checkCommands([{ command: `make ${target}`, where: `${file} (unchanged)` }]));
      }
    }
    if (base === "pyproject.toml") {
      for (const script of pyprojectScripts(content)) {
        facts.push(...checkCommands([{ command: script.name, where: `${file} (unchanged)` }]));
      }
    }
    if (base === "setup.cfg") {
      for (const script of setupCfgScripts(content)) {
        facts.push(...checkCommands([{ command: script.name, where: `${file} (unchanged)` }]));
      }
    }
  }
  return facts;
}

async function unchangedDefinitionCommands(
  inputs: readonly ReviewInput[],
  directory: string,
): Promise<readonly ProjectCommandFact[]> {
  const rootDirectory = path.resolve(directory);
  const changedPaths = new Set(inputs.map((input) => input.path));
  const winners = new Map<string, { directory: string; names: readonly string[] }>();
  for (const file of inputs.map((input) => input.path).sort((a, b) => a.localeCompare(b))) {
    if (isDefinitionFile(file)) continue;
    const winner = await nearestDefinitionDirectory(rootDirectory, file);
    if (winner === null) continue;
    const key = toPosix(path.relative(rootDirectory, winner.directory));
    if (!winners.has(key)) winners.set(key, winner);
  }
  const facts: ProjectCommandFact[] = [];
  for (const key of [...winners.keys()].sort((a, b) => a.localeCompare(b))) {
    const winner = winners.get(key);
    if (winner === undefined) continue;
    facts.push(...(await unchangedCommandsFromDirectory(rootDirectory, winner, changedPaths)));
  }
  return facts;
}

export async function projectCommandFacts(
  inputs: readonly ReviewInput[],
  directory: string,
): Promise<ProjectCommandFacts> {
  const commands: ProjectCommandFact[] = [];
  const configFiles: string[] = [];
  for (const file of inputs.map((input) => input.path).sort((a, b) => a.localeCompare(b))) {
    const isConfig = isBuildOrConfigFile(file);
    if (isConfig) configFiles.push(file);
    const content = inputs.find((input) => input.path === file)?.content;
    if (content === null || content === undefined) continue;
    if (basename(file) === "package.json") commands.push(...checkCommands(npmScripts(file, content)));
    if (basename(file) === "makefile") {
      for (const target of makeTargets(content)) {
        commands.push(...checkCommands([{ command: `make ${target}`, where: file }]));
      }
    }
    if (basename(file) === "pyproject.toml") {
      for (const script of pyprojectScripts(content)) {
        commands.push(...checkCommands([{ command: script.name, where: `${file} [${script.section}]` }]));
      }
    }
    if (basename(file) === "setup.cfg") {
      for (const script of setupCfgScripts(content)) {
        commands.push(...checkCommands([{ command: script.name, where: `${file} [options.entry_points] ${script.section}` }]));
      }
    }
    if (file.split("/").includes("scripts") && !isConfig) {
      commands.push(...checkCommands([{ command: file, where: "a changed script under scripts/" }]));
    }
  }
  commands.push(...(await unchangedDefinitionCommands(inputs, directory)));
  return { commands, configFiles };
}

function mentions(text: string, name: string, afterSlash = false): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const blockedBefore = afterSlash ? "[\\w$@-]" : "[\\w$@/-]";
  return new RegExp(`(?<!${blockedBefore})${escaped}(?![\\w$-])`).test(text);
}

function definingFile(where: string): string {
  const cut = where.search(/ \(| \[| scripts$/);
  return cut === -1 ? where : where.slice(0, cut);
}

export function unmentionedCommands(
  report: string,
  facts: ProjectCommandFacts,
): readonly ProjectCommandFact[] {
  const sharedNames = new Map<string, number>();
  for (const fact of facts.commands) {
    if (fact.command.includes("/")) continue;
    const name = commandName(fact);
    sharedNames.set(name, (sharedNames.get(name) ?? 0) + 1);
  }
  return facts.commands.filter((fact) => {
    if (fact.command.includes("/")) {
      const script = fact.command.split("/").pop() ?? fact.command;
      return !mentions(report, fact.command) && !mentions(report, script, true);
    }
    const name = commandName(fact);
    if (!mentions(report, fact.command) && !mentions(report, name)) return true;
    if ((sharedNames.get(name) ?? 0) > 1 && !mentions(report, definingFile(fact.where))) return true;
    return false;
  });
}

export function cappedConfigFiles(files: readonly string[]): string[] {
  if (files.length <= MAX_PROMPT_CONFIG_FILES) return [...files];
  return [...files.slice(0, MAX_PROMPT_CONFIG_FILES), `… and ${files.length - MAX_PROMPT_CONFIG_FILES} more not shown.`];
}
