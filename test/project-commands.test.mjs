import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { projectCommandFacts, unmentionedCommands } = await import("../dist/project-commands.js");

async function factsFor(inputs) {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-commands-empty-"));
  try {
    return await projectCommandFacts(inputs, root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function treeRoot(prefix, files) {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  await tree(root, files);
  return root;
}

async function tree(root, files) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

function input(path, content, extras = {}) {
  return { path, status: "unstaged", patch: "+x", content, excluded: null, ...extras };
}

const PACKAGE_JSON = JSON.stringify({
  scripts: { lint: "eslint src", test: "vitest run", "lint-staged": "lint-staged" },
});

test("a changed package.json lists each script as an npm command defined in its scripts section", async () => {
  const facts = await factsFor([input("frontend/app/package.json", PACKAGE_JSON)]);
  assert.deepEqual(facts.commands, [
    { command: "npm run lint", where: "frontend/app/package.json scripts" },
    { command: "npm run test", where: "frontend/app/package.json scripts" },
    { command: "npm run lint-staged", where: "frontend/app/package.json scripts" },
  ]);
  assert.ok(facts.configFiles.includes("frontend/app/package.json"));
});

test("a package.json without a scripts section yields no command", async () => {
  const facts = await factsFor([input("package.json", "{}")]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles, ["package.json"]);
});

test("a deleted package.json is named but yields no command", async () => {
  const facts = await factsFor([input("package.json", null, { status: "deleted", patch: "-x" })]);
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
  "validate:: a",
  "\techo a",
].join("\n");

test("a changed Makefile lists its targets as make commands and skips assignments and special targets", async () => {
  const facts = await factsFor([input("Makefile", MAKEFILE)]);
  assert.deepEqual(facts.commands, [
    { command: "make build", where: "Makefile" },
    { command: "make test", where: "Makefile" },
    { command: "make validate", where: "Makefile" },
  ]);
});

test("a changed Makefile lists only its check targets", async () => {
  const facts = await factsFor([input("Makefile", "devserver:\n\tnpm run dev\n\nlint:\n\teslint src\n")]);
  assert.deepEqual(facts.commands, [{ command: "make lint", where: "Makefile" }]);
});

const PYPROJECT = [
  "[project]",
  'name = "app"',
  "",
  "[project.scripts]",
  'app-lint = "app.main:main"',
  "",
  "[tool.pytest.ini_options]",
  'addopts = "-q"',
  "",
  "[tool.poetry.scripts]",
  'app-migrate = "app.worker:run"',
].join("\n");

test("a changed pyproject.toml lists its script entry names from project and tool script sections", async () => {
  const facts = await factsFor([input("pyproject.toml", PYPROJECT)]);
  assert.deepEqual(facts.commands, [
    { command: "app-lint", where: "pyproject.toml [project.scripts]" },
    { command: "app-migrate", where: "pyproject.toml [tool.poetry.scripts]" },
  ]);
});

const SETUP_CFG = [
  "[metadata]",
  "name = app",
  "",
  "[options.entry_points]",
  "console_scripts =",
  "    app-lint = app.main:main",
  "scripts =",
  "    app-fmt = app.fix:main",
].join("\n");

test("a changed setup.cfg lists its console_scripts and scripts entry names", async () => {
  const facts = await factsFor([input("setup.cfg", SETUP_CFG)]);
  assert.deepEqual(facts.commands, [
    { command: "app-lint", where: "setup.cfg [options.entry_points] console_scripts" },
    { command: "app-fmt", where: "setup.cfg [options.entry_points] scripts" },
  ]);
});

test("a changed file under a scripts directory is listed by its path", async () => {
  const facts = await factsFor([input("scripts/check.py", "#!/usr/bin/env python3\n")]);
  assert.deepEqual(facts.commands, [{ command: "scripts/check.py", where: "a changed script under scripts/" }]);
});

const CHECK_WORDS_PACKAGE = JSON.stringify({
  scripts: {
    lint: "eslint src",
    test: "vitest run",
    build: "vite build",
    typecheck: "tsc --noEmit",
    "type-check": "tsc --noEmit",
    check: "biome check .",
    validate: "node validate.js",
    verify: "node verify.js",
    format: "prettier --check .",
    fmt: "gofmt -l .",
    migrate: "prisma migrate",
    compile: "tsc",
  },
});

test("each check word in a package.json scripts section is listed", async () => {
  const facts = await factsFor([input("package.json", CHECK_WORDS_PACKAGE)]);
  assert.deepEqual(
    facts.commands.map((fact) => fact.command),
    [
      "npm run lint",
      "npm run test",
      "npm run build",
      "npm run typecheck",
      "npm run type-check",
      "npm run check",
      "npm run validate",
      "npm run verify",
      "npm run format",
      "npm run fmt",
      "npm run migrate",
      "npm run compile",
    ],
  );
});

test("compounds of check words are listed", async () => {
  const facts = await factsFor([
    input("package.json", JSON.stringify({ scripts: { "test:unit": "vitest run unit", "lint:fix": "eslint --fix src" } })),
  ]);
  assert.deepEqual(facts.commands, [
    { command: "npm run test:unit", where: "package.json scripts" },
    { command: "npm run lint:fix", where: "package.json scripts" },
  ]);
});

test("watch, serve, dev, start and preview names are not listed", async () => {
  const facts = await factsFor([
    input(
      "package.json",
      JSON.stringify({
        scripts: {
          dev: "vite",
          start: "node server.js",
          serve: "vite preview",
          preview: "vite preview",
          "test:watch": "vitest --watch",
          lint: "eslint src",
        },
      }),
    ),
  ]);
  assert.deepEqual(facts.commands, [{ command: "npm run lint", where: "package.json scripts" }]);
});

test("an unchanged package.json lists only its check commands to the walk", async () => {
  const root = await treeRoot("local-reviewer-commands-tree-", {
    "frontend/app/package.json": JSON.stringify({ scripts: { lint: "eslint src", dev: "vite", "test:watch": "vitest --watch" } }),
  });
  try {
    const facts = await projectCommandFacts([input("frontend/app/src/main.ts", "code\n")], root);
    assert.deepEqual(facts.commands, [{ command: "npm run lint", where: "frontend/app/package.json (unchanged)" }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a changed script under scripts/ is listed only when its name names a check", async () => {
  const facts = await factsFor([
    input("scripts/check.py", "#!/usr/bin/env python3\n"),
    input("scripts/deploy.sh", "#!/usr/bin/env bash\n"),
    input("scripts/test-data.sh", "#!/usr/bin/env bash\n"),
  ]);
  assert.deepEqual(facts.commands, [
    { command: "scripts/check.py", where: "a changed script under scripts/" },
    { command: "scripts/test-data.sh", where: "a changed script under scripts/" },
  ]);
});

test("changed build files without a parseable command are named and yield no command", async () => {
  const facts = await factsFor([
    input("go.mod", "module app\n"),
    input("Cargo.toml", "[package]\n"),
    input("backend/build.gradle", "plugins {}\n"),
    input("backend/pom.xml", "<project/>\n"),
  ]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles.sort(), ["Cargo.toml", "backend/build.gradle", "backend/pom.xml", "go.mod"]);
});

test("changed configuration files are named; ordinary source and lock files are not", async () => {
  const facts = await factsFor([
    input("frontend/app/eslint.config.mjs", "export default []\n"),
    input("tsconfig.json", "{}\n"),
    input(".eslintrc.json", "{}\n"),
    input("src/cli.ts", "code\n"),
    input("package-lock.json", "{}\n"),
  ]);
  assert.deepEqual(facts.commands, []);
  assert.deepEqual(facts.configFiles.sort(), [".eslintrc.json", "frontend/app/eslint.config.mjs", "tsconfig.json"]);
});

test("a change touching no command definition or configuration file yields empty facts", async () => {
  const facts = await factsFor([input("src/cli.ts", "code\n")]);
  assert.deepEqual(facts, { commands: [], configFiles: [] });
});

test("unmentionedCommands lists commands whose name the report never mentions", async () => {
  const facts = await factsFor([
    input("frontend/app/package.json", JSON.stringify({ scripts: { lint: "eslint src", test: "vitest run" } })),
    input("Makefile", "build:\n\tgo build\n"),
  ]);
  const silent = unmentionedCommands("The build passes; npm run test still runs.", facts);
  assert.deepEqual(silent, [{ command: "npm run lint", where: "frontend/app/package.json scripts" }]);
});

test("a bare command name in the report counts as a mention; a shared prefix does not", async () => {
  const facts = await factsFor([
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

test("unmentionedCommands lists a script path when the report names neither it nor its basename", async () => {
  const facts = await factsFor([input("scripts/check.py", "#!/usr/bin/env python3\n")]);
  assert.equal(unmentionedCommands("nothing else came up", facts).length, 1);
  assert.deepEqual(unmentionedCommands("scripts/check.py exits non-zero", facts), []);
  assert.deepEqual(unmentionedCommands("check.py exits non-zero", facts), []);
});

test("unmentionedCommands is empty when no command was extracted", async () => {
  const facts = await factsFor([input("eslint.config.mjs", "export default []\n")]);
  assert.deepEqual(unmentionedCommands("any report", facts), []);
});

const TREE_ROOT_FILES = {
  "package.json": JSON.stringify({ scripts: { bootstrap: "echo root", check: "biome check ." } }),
  "frontend/app/package.json": JSON.stringify({ scripts: { lint: "eslint src" } }),
};

test("the nearest definition file wins and definition files above it are not read", async () => {
  const root = await treeRoot("local-reviewer-commands-tree-", TREE_ROOT_FILES);
  try {
    const facts = await projectCommandFacts(
      [input("frontend/app/src/main.ts", "code\n")],
      root,
    );
    assert.deepEqual(facts.commands, [
      { command: "npm run lint", where: "frontend/app/package.json (unchanged)" },
    ]);
    assert.deepEqual(facts.configFiles, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a root-level source file lists the root definition file's commands with the unchanged mark", async () => {
  const root = await treeRoot("local-reviewer-commands-tree-", TREE_ROOT_FILES);
  try {
    const facts = await projectCommandFacts([input("src/util.ts", "code\n")], root);
    assert.deepEqual(facts.commands, [
      { command: "npm run check", where: "package.json (unchanged)" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("two changed files under two different packages list only their own commands", async () => {
  const root = await treeRoot("local-reviewer-commands-tree-", {
    ...TREE_ROOT_FILES,
    "backend/go.mod": "module example/backend\n",
  });
  try {
    const facts = await projectCommandFacts(
      [input("frontend/app/src/main.ts", "code\n"), input("backend/api/server.go", "package api\n")],
      root,
    );
    assert.deepEqual(facts.commands, [
      { command: "npm run lint", where: "frontend/app/package.json (unchanged)" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a changed file with no definition file anywhere above it lists nothing", async () => {
  const root = await treeRoot("local-reviewer-commands-bare-", { "src/deep/util.ts": "code\n" });
  try {
    const facts = await projectCommandFacts([input("src/deep/util.ts", "code\n")], root);
    assert.deepEqual(facts, { commands: [], configFiles: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a definition file above a node_modules directory is not followed", async () => {
  const root = await treeRoot("local-reviewer-commands-tree-", TREE_ROOT_FILES);
  try {
    const facts = await projectCommandFacts(
      [input("node_modules/dep/index.js", "module.exports = 1\n")],
      root,
    );
    assert.deepEqual(facts, { commands: [], configFiles: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a changed definition file keeps its own form and is not listed again as unchanged", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-commands-changed-"));
  try {
    await tree(root, { "README.md": "unused\n" });
    const facts = await projectCommandFacts(
      [
        input("package.json", JSON.stringify({ scripts: { lint: "eslint src" } })),
        input("src/util.ts", "code\n"),
      ],
      root,
    );
    assert.deepEqual(facts.commands, [
      { command: "npm run lint", where: "package.json scripts" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a report naming a script by its path counts as a mention of the listed command", () => {
  const facts = {
    commands: [
      { command: "cases/36-shell-syntax-validate/scripts/cleanup_tmp.sh", where: "a changed script under scripts/" },
    ],
    configFiles: [],
  };
  assert.deepEqual(unmentionedCommands("`scripts/cleanup_tmp.sh` exits non-zero", facts), []);
  assert.deepEqual(unmentionedCommands("cases/36-shell-syntax-validate/scripts/cleanup_tmp.sh fails", facts), []);
  assert.equal(unmentionedCommands("nothing else came up", facts).length, 1);
});

test("a report naming a command from an unchanged definition counts as a mention", () => {
  const facts = {
    commands: [{ command: "npm run lint", where: "frontend/app/package.json (unchanged)" }],
    configFiles: [],
  };
  assert.deepEqual(unmentionedCommands("the lint script fails", facts), []);
  assert.deepEqual(unmentionedCommands("npm run lint passes", facts), []);
  assert.equal(unmentionedCommands("package.json scripts are untouched", facts).length, 1);
});

test("a definition file behind a symlinked ancestor directory is not read", async () => {
  const root = await treeRoot("local-reviewer-commands-link-", {
    "checkout/app/keep.ts": "code\n",
    "outside/package.json": JSON.stringify({ scripts: { lint: "eslint src" } }),
  });
  try {
    await symlink(path.join(root, "outside"), path.join(root, "checkout", "app", "link"));
    const facts = await projectCommandFacts([input("app/link/whatever.ts", "code\n")], path.join(root, "checkout"));
    assert.deepEqual(facts.commands, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a definition file behind a symlinked ancestor inside the checkout is still read", async () => {
  const root = await treeRoot("local-reviewer-commands-link-", {
    "checkout/app/real/package.json": JSON.stringify({ scripts: { lint: "eslint src" } }),
  });
  try {
    await symlink(path.join(root, "checkout", "app", "real"), path.join(root, "checkout", "app", "link"));
    const facts = await projectCommandFacts([input("app/link/whatever.ts", "code\n")], path.join(root, "checkout"));
    assert.deepEqual(facts.commands, [{ command: "npm run lint", where: "app/link/package.json (unchanged)" }]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an unchanged definition file symlinked outside the checkout is not read", async () => {
  const root = await treeRoot("local-reviewer-commands-link-", {
    "checkout/frontend/app/src/main.ts": "code\n",
    "outside/package.json": JSON.stringify({ scripts: { lint: "eslint src" } }),
  });
  try {
    await symlink(
      path.join(root, "outside", "package.json"),
      path.join(root, "checkout", "frontend", "app", "package.json"),
    );
    const facts = await projectCommandFacts([input("frontend/app/src/main.ts", "code\n")], path.join(root, "checkout"));
    assert.deepEqual(facts.commands, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const SHARED_SCRIPT_CLIENT = JSON.stringify({ scripts: { test: "vitest run" } });
const SHARED_SCRIPT_SERVER = JSON.stringify({ scripts: { test: "node --test" } });

test("a shared script name in one package's scope clears that command and never assesses the other package", async () => {
  const root = await treeRoot("local-reviewer-commands-shared-", {
    "client/package.json": SHARED_SCRIPT_CLIENT,
    "server/package.json": SHARED_SCRIPT_SERVER,
  });
  try {
    const facts = await projectCommandFacts([input("client/src/app.ts", "code\n")], root);
    assert.deepEqual(facts.commands, [
      { command: "npm run test", where: "client/package.json (unchanged)" },
    ]);
    assert.deepEqual(unmentionedCommands("npm run test passes", facts), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a report citing the defining path clears only that package's shared command", async () => {
  const facts = await factsFor([
    input("client/package.json", SHARED_SCRIPT_CLIENT),
    input("server/package.json", SHARED_SCRIPT_SERVER),
  ]);
  assert.deepEqual(unmentionedCommands("the client/package.json test script still passes", facts), [
    { command: "npm run test", where: "server/package.json scripts" },
  ]);
});

test("a bare shared name with both commands in scope clears neither", async () => {
  const facts = await factsFor([
    input("client/package.json", SHARED_SCRIPT_CLIENT),
    input("server/package.json", SHARED_SCRIPT_SERVER),
  ]);
  assert.deepEqual(unmentionedCommands("npm run test still passes", facts), [
    { command: "npm run test", where: "client/package.json scripts" },
    { command: "npm run test", where: "server/package.json scripts" },
  ]);
  assert.deepEqual(unmentionedCommands("the test script passes", facts), [
    { command: "npm run test", where: "client/package.json scripts" },
    { command: "npm run test", where: "server/package.json scripts" },
  ]);
});

test("an unchanged definition file above the read limit yields no commands", async () => {
  const root = await treeRoot("local-reviewer-commands-big-", {
    "app/package.json": JSON.stringify({ scripts: { lint: "eslint src" }, padding: "x".repeat(1024 * 1024) }),
    "app/src/main.ts": "code\n",
  });
  try {
    const facts = await projectCommandFacts([input("app/src/main.ts", "code\n")], root);
    assert.deepEqual(facts.commands, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
