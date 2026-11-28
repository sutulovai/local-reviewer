import assert from "node:assert/strict";
import { test } from "node:test";

const { projectCommandFacts, unmentionedCommands } = await import("../dist/project-commands.js");

function input(path, content, extras = {}) {
  return { path, status: "unstaged", patch: "+x", content, excluded: null, ...extras };
}

const PACKAGE_JSON = JSON.stringify({
  scripts: { lint: "eslint src", test: "vitest run", "lint-staged": "lint-staged" },
});

test("a changed package.json lists each script as an npm command defined in its scripts section", () => {
  const facts = projectCommandFacts([input("frontend/app/package.json", PACKAGE_JSON)]);
  assert.deepEqual(facts.commands, [
    { command: "npm run lint", where: "frontend/app/package.json scripts" },
    { command: "npm run test", where: "frontend/app/package.json scripts" },
    { command: "npm run lint-staged", where: "frontend/app/package.json scripts" },
  ]);
  assert.ok(facts.configFiles.includes("frontend/app/package.json"));
});

test("a package.json without a scripts section yields no command", () => {
  const facts = projectCommandFacts([input("package.json", "{}")]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles, ["package.json"]);
});

test("a deleted package.json is named but yields no command", () => {
  const facts = projectCommandFacts([input("package.json", null, { status: "deleted", patch: "-x" })]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles, ["package.json"]);
});

const MAKEFILE = [
  "PREFIX = /usr/local",
  "VARS ::= set",
  "",
  "build: deps",
  "\tgo build ./...",
  "",
  ".PHONY: build test",
  "",
  "test:",
  "\tgo test ./...",
  "double:: a",
  "\techo a",
].join("\n");

test("a changed Makefile lists its targets as make commands and skips assignments and special targets", () => {
  const facts = projectCommandFacts([input("Makefile", MAKEFILE)]);
  assert.deepEqual(facts.commands, [
    { command: "make build", where: "Makefile" },
    { command: "make test", where: "Makefile" },
    { command: "make double", where: "Makefile" },
  ]);
});

const PYPROJECT = [
  "[project]",
  'name = "app"',
  "",
  "[project.scripts]",
  'app-cli = "app.main:main"',
  "",
  "[tool.pytest.ini_options]",
  'addopts = "-q"',
  "",
  "[tool.poetry.scripts]",
  'app-worker = "app.worker:run"',
].join("\n");

test("a changed pyproject.toml lists its script entry names from project and tool script sections", () => {
  const facts = projectCommandFacts([input("pyproject.toml", PYPROJECT)]);
  assert.deepEqual(facts.commands, [
    { command: "app-cli", where: "pyproject.toml [project.scripts]" },
    { command: "app-worker", where: "pyproject.toml [tool.poetry.scripts]" },
  ]);
});

const SETUP_CFG = [
  "[metadata]",
  "name = app",
  "",
  "[options.entry_points]",
  "console_scripts =",
  "    app-cli = app.main:main",
  "scripts =",
  "    app-fix = app.fix:main",
].join("\n");

test("a changed setup.cfg lists its console_scripts and scripts entry names", () => {
  const facts = projectCommandFacts([input("setup.cfg", SETUP_CFG)]);
  assert.deepEqual(facts.commands, [
    { command: "app-cli", where: "setup.cfg [options.entry_points] console_scripts" },
    { command: "app-fix", where: "setup.cfg [options.entry_points] scripts" },
  ]);
});

test("a changed file under a scripts directory is listed by its path", () => {
  const facts = projectCommandFacts([input("scripts/check.py", "#!/usr/bin/env python3\n")]);
  assert.deepEqual(facts.commands, [{ command: "scripts/check.py", where: "a changed script under scripts/" }]);
});

test("changed build files without a parseable command are named and yield no command", () => {
  const facts = projectCommandFacts([
    input("go.mod", "module app\n"),
    input("Cargo.toml", "[package]\n"),
    input("backend/build.gradle", "plugins {}\n"),
    input("backend/pom.xml", "<project/>\n"),
  ]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles.sort(), ["Cargo.toml", "backend/build.gradle", "backend/pom.xml", "go.mod"]);
});

test("changed configuration files are named; ordinary source and lock files are not", () => {
  const facts = projectCommandFacts([
    input("frontend/app/eslint.config.mjs", "export default []\n"),
    input("tsconfig.json", "{}\n"),
    input(".eslintrc.json", "{}\n"),
    input("src/cli.ts", "code\n"),
    input("package-lock.json", "{}\n"),
  ]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles.sort(), [".eslintrc.json", "frontend/app/eslint.config.mjs", "tsconfig.json"]);
});

test("a change touching no command definition or configuration file yields empty facts", () => {
  const facts = projectCommandFacts([input("src/cli.ts", "code\n")]);
  assert.deepEqual(facts, { commands: [], configFiles: [] });
});

test("unmentionedCommands lists commands whose name the report never mentions", () => {
  const facts = projectCommandFacts([
    input("frontend/app/package.json", JSON.stringify({ scripts: { lint: "eslint src", test: "vitest run" } })),
    input("Makefile", "build:\n\tgo build\n"),
  ]);
  const silent = unmentionedCommands("The build passes; npm run test still runs.", facts);
  assert.deepEqual(silent, [{ command: "npm run lint", where: "frontend/app/package.json scripts" }]);
});

test("a bare command name in the report counts as a mention; a shared prefix does not", () => {
  const facts = projectCommandFacts([
    input("package.json", JSON.stringify({ scripts: { lint: "eslint src", "lint-staged": "lint-staged" } })),
  ]);
  assert.deepEqual(unmentionedCommands("the lint script now fails", facts), [
    { command: "npm run lint-staged", where: "package.json scripts" },
  ]);
  assert.deepEqual(unmentionedCommands("lint-staged config is untouched", facts), [
    { command: "npm run lint", where: "package.json scripts" },
  ]);
  assert.equal(unmentionedCommands("eslint reports nothing new", facts).length, 2);
});

test("unmentionedCommands lists a script path when the report names neither it nor its basename", () => {
  const facts = projectCommandFacts([input("scripts/check.py", "#!/usr/bin/env python3\n")]);
  assert.equal(unmentionedCommands("nothing else came up", facts).length, 1);
  assert.deepEqual(unmentionedCommands("scripts/check.py exits non-zero", facts), []);
  assert.deepEqual(unmentionedCommands("check.py exits non-zero", facts), []);
});

test("unmentionedCommands is empty when no command was extracted", () => {
  const facts = projectCommandFacts([input("eslint.config.mjs", "export default []\n")]);
  assert.deepEqual(unmentionedCommands("any report", facts), []);
});
