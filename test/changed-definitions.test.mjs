import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { changedDefinitionLocations, definitionReferences, untracedDefinitions, MAX_REFERENCES_PER_DEFINITION, MAX_REFERENCE_QUERIES } =
  await import("../dist/changed-definitions.js");
const { preflightBudget } = await import("../dist/review-selection.js");

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

test("a function with a changed body is listed at its signature line", () => {
  const patch = [
    "diff --git a/calc.py b/calc.py",
    "index 1111111..2222222 100644",
    "--- a/calc.py",
    "+++ b/calc.py",
    "@@ -1,3 +1,3 @@",
    " def add(a, b):",
    "-    return a - b",
    "+    return a + b",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("calc.py", patch), [{ path: "calc.py", name: "add", line: 1 }]);
});

test("a method inside a class is listed, the unchanged class is not", () => {
  const patch = [
    "@@ -1,6 +1,6 @@",
    " export class Cart {",
    "   total() {",
    "-    return this.sum - this.discount;",
    "+    return this.sum + this.discount;",
    "   }",
    " }",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("cart.ts", patch), [{ path: "cart.ts", name: "total", line: 2 }]);
});

test("a changed constant is listed", () => {
  const patch = [
    "@@ -1,2 +1,2 @@",
    "-const MAX_RETRIES = 3;",
    "+const MAX_RETRIES = 5;",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("config.ts", patch), [
    { path: "config.ts", name: "MAX_RETRIES", line: 1 },
  ]);
});

test("an unchanged definition above another definition's changed line is not listed", () => {
  const patch = [
    "@@ -1,6 +1,6 @@",
    " def alpha():",
    "     return 1",
    " ",
    " def beta():",
    "-    return 2",
    "+    return 3",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("flow.py", patch), [{ path: "flow.py", name: "beta", line: 4 }]);
});

test("a non-code file yields no definitions", () => {
  const patch = [
    "@@ -1,2 +1,3 @@",
    " intro",
    "+function shaped() {",
    "+body text",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("notes.md", patch), []);
});

test("a removed definition is listed at the new-side position of the removal", () => {
  const patch = [
    "@@ -1,4 +1,2 @@",
    " def keep():",
    "     return 1",
    "-def legacy():",
    "-    return 0",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("old.py", patch), [{ path: "old.py", name: "legacy", line: 3 }]);
});

test("an added definition line is listed once", () => {
  const patch = [
    "@@ -0,0 +1,3 @@",
    "+export function greet(name) {",
    "+  return name;",
    "+}",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("new.ts", patch), [{ path: "new.ts", name: "greet", line: 1 }]);
});

test("an interface replaced by a type alias yields one entry", () => {
  const patch = [
    "@@ -1,3 +1,3 @@",
    "-interface Options {",
    "-  retries: number;",
    "+type Options = {",
    "+  retries: number;",
    "+}",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("options.ts", patch), [{ path: "options.ts", name: "Options", line: 1 }]);
});

test("a Go method with a receiver and a Rust fn are listed", () => {
  const go = [
    "@@ -1,4 +1,4 @@",
    " type Server struct {",
    "   port int",
    " }",
    "-func (s *Server) Start() error {",
    "-    return nil",
    "+func (s *Server) Start() error {",
    "+    return errors.New(\"down\")",
    "+}",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("server.go", go), [{ path: "server.go", name: "Start", line: 4 }]);
  const rust = [
    "@@ -2,3 +2,3 @@",
    " impl Gate {",
    "-    fn open(&self) -> bool {",
    "-        true",
    "+    fn open(&self) -> bool {",
    "+        false",
    "+    }",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("gate.rs", rust), [{ path: "gate.rs", name: "open", line: 3 }]);
});

test("the same definition line seen in two hunks is listed once", () => {
  const patch = [
    "@@ -1,4 +1,5 @@",
    " def widen():",
    "     x = 1",
    "-    return x",
    "+    return x + 0",
    "@@ -10,3 +11,3 @@",
    " def shrink():",
    "-    return 9",
    "+    return 8",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("both.py", patch), [
    { path: "both.py", name: "widen", line: 1 },
    { path: "both.py", name: "shrink", line: 11 },
  ]);
});

test("a combined hunk after a normal hunk is excluded and the normal hunk keeps its definition", () => {
  const patch = [
    "@@ -1,3 +1,4 @@",
    " base",
    "+def added():",
    "+    return 0",
    "@@@ -1,3 -1,3 +1,9 @@@",
    "++<<<<<<< HEAD",
    "+ def side_helper():",
    "+     return 1",
    "++=======",
    "++>>>>>>> side",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("conf.py", patch), [
    { path: "conf.py", name: "added", line: 2 },
  ]);
});

test("a combined-only unmerged patch yields no definitions", () => {
  const patch = [
    "diff --cc conf.py",
    "index 86c604a,00ec04b..0000000",
    "--- a/conf.py",
    "+++ b/conf.py",
    "@@@ -1,3 -1,3 +1,9 @@@",
    "++<<<<<<< HEAD",
    " +left",
    "+ def side_helper():",
    " +    return 1",
    "++>>>>>>> side",
  ].join("\n");
  assert.deepEqual(changedDefinitionLocations("conf.py", patch), []);
});

test("untracedDefinitions returns references the report does not cite", () => {
  const traced = [
    {
      definition: { path: "calc.py", name: "add", line: 1 },
      references: [{ path: "app.py", line: 3 }, { path: "calc.py", line: 5 }],
    },
    { definition: { path: "a.ts", name: "f", line: 1 }, references: [] },
  ];
  assert.deepEqual(untracedDefinitions("the report cites app.py:3 only", traced), [
    {
      definition: { path: "calc.py", name: "add", line: 1 },
      references: [{ path: "calc.py", line: 5 }],
    },
  ]);
  assert.deepEqual(untracedDefinitions("cites app.py:3 and calc.py:5", traced), []);
});

test("a reference cited inside a range is traced and an uncited one is still listed", () => {
  const traced = [
    {
      definition: { path: "calc.py", name: "add", line: 1 },
      references: [{ path: "app.py", line: 3 }, { path: "app.py", line: 30 }],
    },
  ];
  const report = "the caller at app.py:1-5 receives the new sum";
  assert.deepEqual(untracedDefinitions(report, traced), [
    {
      definition: { path: "calc.py", name: "add", line: 1 },
      references: [{ path: "app.py", line: 30 }],
    },
  ]);
  assert.deepEqual(untracedDefinitions("app.py:3 and app.py:30", traced), []);
});

test("finds unchanged references across files and skips non-word hits and node_modules", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    await writeFile(path.join(root, "app.py"), "from calc import add\n\nprint(add(1, 2))\n");
    await writeFile(path.join(root, "other.py"), 'address = "x"\n');
    await mkdir(path.join(root, "node_modules"));
    await writeFile(path.join(root, "node_modules", "plugin.py"), "add(9, 9)\n");
    git("add", "--", "calc.py", "app.py", "other.py");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "add", line: 1 }]);
    assert.deepEqual(traced, [
      {
        definition: { path: "calc.py", name: "add", line: 1 },
        references: [{ path: "app.py", line: 1 }, { path: "app.py", line: 3 }],
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("prose files are not searched for references, source and configuration files are", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def investigate(amount):\n    return amount\n");
    await writeFile(path.join(root, "plan.md"), "We investigate the refund flow.\n");
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "notes.md"), "investigate again tomorrow\n");
    await writeFile(path.join(root, "config.json"), '{"handler": "investigate"}\n');
    await writeFile(path.join(root, "settings.yaml"), "handler: investigate\n");
    git("add", "--", "calc.py", "plan.md", "src/notes.md", "config.json", "settings.yaml");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    await writeFile(path.join(root, "untracked.py"), "investigate(1)\n");
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "investigate", line: 1 }]);
    assert.deepEqual(traced, [
      {
        definition: { path: "calc.py", name: "investigate", line: 1 },
        references: [
          { path: "config.json", line: 1 },
          { path: "settings.yaml", line: 1 },
          { path: "untracked.py", line: 1 },
        ],
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a name with no matches yields no references", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    git("add", "--", "calc.py");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "never_named", line: 1 }]);
    assert.deepEqual(traced, [
      { definition: { path: "calc.py", name: "never_named", line: 1 }, references: [] },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reference search stops at the query budget and names the omission", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-budget-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def keep():\n    return 1\n");
    git("add", "--", "calc.py");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    await writeFile(path.join(root, "caller.py"), "symbol_0()\n");
    const total = MAX_REFERENCE_QUERIES + 112;
    const definitions = Array.from({ length: total }, (_, index) => ({
      path: "calc.py",
      name: `symbol_${index}`,
      line: index + 1,
    }));
    const budget = preflightBudget();
    const traced = await definitionReferences(root, definitions, budget);

    assert.equal(budget.referenceQueries, MAX_REFERENCE_QUERIES, String(budget.referenceQueries));
    assert.equal(budget.gitInvocations, MAX_REFERENCE_QUERIES, String(budget.gitInvocations));
    assert.deepEqual(budget.omissions, [
      `Preflight budget reached: reference search covered ${MAX_REFERENCE_QUERIES} of ${total} changed definitions.`,
    ]);
    assert.equal(traced.length, total);
    assert.deepEqual(traced[0].references, [{ path: "caller.py", line: 1 }]);
    assert.ok(traced.slice(1).every((entry) => entry.references.length === 0));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reference queries count distinct names once and the aggregate trip names the omission", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-names-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    git("add", "--", "calc.py");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    await writeFile(path.join(root, "use.py"), "value = add(1, 2)\n");
    const definitions = [
      { path: "calc.py", name: "add", line: 1 },
      { path: "calc.py", name: "add", line: 4 },
      { path: "calc.py", name: "unused_name", line: 7 },
    ];
    const budget = preflightBudget(1);
    const traced = await definitionReferences(root, definitions, budget);

    assert.equal(budget.referenceQueries, 1, String(budget.referenceQueries));
    assert.equal(budget.gitInvocations, 1, String(budget.gitInvocations));
    assert.deepEqual(budget.omissions, [
      "Preflight budget reached: reference search covered 1 of 2 changed definitions.",
    ]);
    assert.equal(traced.length, 3);
    assert.ok(traced[0].references.length > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a buffer-limit failure marks the search incomplete instead of reporting no references", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-fail-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    const filler = "x".repeat(70 * 1024 * 1024);
    await writeFile(path.join(root, "big.dat"), `${filler} add_marker end\n`);
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    git("add", "--", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    const budget = preflightBudget();
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "add_marker", line: 1 }], budget);
    assert.equal(traced[0].searchIncomplete, true);
    assert.deepEqual(traced[0].references, []);
    assert.equal(budget.referenceQueries, 1, String(budget.referenceQueries));
    assert.ok(
      budget.omissions.some((line) => line.startsWith("Reference search incomplete:")),
      JSON.stringify(budget.omissions),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed git process marks the search incomplete instead of throwing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-norepo-"));
  try {
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "add", line: 1 }]);
    assert.equal(traced[0].searchIncomplete, true);
    assert.deepEqual(traced[0].references, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("display keeps changed-path references and the full set stays available beyond the cap", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-cap-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    for (let index = 1; index <= 20; index += 1) {
      await writeFile(path.join(root, `caller-${String(index).padStart(2, "0")}.py`), `add(${index}, 0)\n`);
    }
    await writeFile(path.join(root, "helper.py"), "def assist():\n    return add(9)\n");
    git("add", "--", ".");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    const traced = await definitionReferences(root, [
      { path: "calc.py", name: "add", line: 1 },
      { path: "helper.py", name: "assist", line: 1 },
    ]);
    const addEntry = traced.find((entry) => entry.definition.name === "add");
    assert.deepEqual(addEntry.allReferences[20], { path: "helper.py", line: 2 });
    assert.equal(addEntry.allReferences.length, 21);
    assert.equal(addEntry.references.length, MAX_REFERENCES_PER_DEFINITION);
    assert.deepEqual(addEntry.references[0], { path: "helper.py", line: 2 });
    assert.ok(!addEntry.references.some((reference) => reference.path === "caller-20.py"));
    assert.ok(addEntry.references.some((reference) => reference.path === "caller-01.py"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("references are capped per definition", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-defs-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    await writeFile(path.join(root, "calc.py"), "def add(a, b):\n    return a + b\n");
    for (let index = 1; index <= MAX_REFERENCES_PER_DEFINITION + 5; index += 1) {
      await writeFile(path.join(root, `caller-${index}.py`), `add(${index}, 0)\n`);
    }
    git("add", "--", "calc.py");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Base");
    const traced = await definitionReferences(root, [{ path: "calc.py", name: "add", line: 1 }]);
    assert.equal(traced.length, 1);
    assert.equal(traced[0].references.length, MAX_REFERENCES_PER_DEFINITION);
    assert.ok(traced[0].references.every((reference) => reference.path.startsWith("caller-")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
