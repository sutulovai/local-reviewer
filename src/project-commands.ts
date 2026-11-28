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

const MAX_PROMPT_CONFIG_FILES = 20;

export function projectCommandFacts(inputs: readonly ReviewInput[]): ProjectCommandFacts {
  const commands: ProjectCommandFact[] = [];
  const configFiles: string[] = [];
  for (const file of inputs.map((input) => input.path).sort((a, b) => a.localeCompare(b))) {
    const isConfig = isBuildOrConfigFile(file);
    if (isConfig) configFiles.push(file);
    const content = inputs.find((input) => input.path === file)?.content;
    if (content === null || content === undefined) continue;
    if (basename(file) === "package.json") commands.push(...npmScripts(file, content));
    if (basename(file) === "makefile") {
      for (const target of makeTargets(content)) commands.push({ command: `make ${target}`, where: file });
    }
    if (basename(file) === "pyproject.toml") {
      for (const entry of pyprojectScripts(content)) {
        commands.push({ command: entry.name, where: `${file} [${entry.section}]` });
      }
    }
    if (basename(file) === "setup.cfg") {
      for (const entry of setupCfgScripts(content)) {
        commands.push({ command: entry.name, where: `${file} [options.entry_points] ${entry.section}` });
      }
    }
    if (file.split("/").includes("scripts") && !isConfig) {
      commands.push({ command: file, where: "a changed script under scripts/" });
    }
  }
  return { commands, configFiles };
}

function mentions(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w$@/-])${escaped}(?![\\w$-])`).test(text);
}

function commandName(fact: ProjectCommandFact): string {
  if (fact.command.includes("/")) return fact.command.split("/").pop() ?? fact.command;
  const parts = fact.command.split(" ");
  return parts[parts.length - 1] ?? fact.command;
}

export function unmentionedCommands(
  report: string,
  facts: ProjectCommandFacts,
): readonly ProjectCommandFact[] {
  return facts.commands.filter((fact) => {
    const name = commandName(fact);
    return !mentions(report, fact.command) && !mentions(report, name);
  });
}

export function cappedConfigFiles(files: readonly string[]): string[] {
  if (files.length <= MAX_PROMPT_CONFIG_FILES) return [...files];
  return [...files.slice(0, MAX_PROMPT_CONFIG_FILES), `… and ${files.length - MAX_PROMPT_CONFIG_FILES} more not shown.`];
}
