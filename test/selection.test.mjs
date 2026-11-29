import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const {
  selectChanges,
  boundedCheckoutRead,
  preflightBudget,
  MAX_PREFLIGHT_GIT_INVOCATIONS,
  MAX_PREFLIGHT_FILE_READS,
  MAX_PREFLIGHT_READ_BYTES,
  withOmissions,
} = await import("../dist/review-selection.js");
const { addedCommentLocations } = await import("../dist/comment-lines.js");
const { commentRulePresent } = await import("../dist/comment-rule.js");
const { projectCommandFacts } = await import("../dist/project-commands.js");
const { changedDefinitionLocations, definitionReferences } = await import("../dist/changed-definitions.js");
const { planBatches } = await import("../dist/review-batches.js");

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-selection-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  const git = (...args) =>
    execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: checkout,
      env: GIT_ENV,
      encoding: "utf8",
    });
  git("init", "--template=", "-q", "-b", "main");
  const commit = (message) =>
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", message);
  await writeFile(path.join(checkout, "kept.py"), "one\n");
  await writeFile(path.join(checkout, ".gitignore"), "secret.log\n");
  git("add", "--", "kept.py", ".gitignore");
  commit("base");
  return { root, checkout, git, commit };
}

test("lists staged, unstaged, and untracked changes without ignored files", async () => {
  const { root, checkout, git } = await fixture();
  try {
    await writeFile(path.join(checkout, "staged.txt"), "staged\n");
    git("add", "--", "staged.txt");
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    await writeFile(path.join(checkout, "untracked.txt"), "untracked\n");
    await writeFile(path.join(checkout, "secret.log"), "token\n");

    const selection = await selectChanges(checkout);

    assert.deepEqual(
      selection.inputs.map((input) => input.path).sort(),
      ["kept.py", "staged.txt", "untracked.txt"],
    );
    assert.deepEqual(
      Object.fromEntries(selection.inputs.map((input) => [input.path, input.status])),
      { "kept.py": "unstaged", "staged.txt": "staged", "untracked.txt": "untracked" },
    );
    const untracked = selection.inputs.find((input) => input.path === "untracked.txt");
    assert.equal(untracked.contentRead, true);
    assert.equal(untracked.content, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("retains untracked manifest text for its consumer and drops other untracked text", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "package.json"), '{"name":"fixture"}\n');
    await writeFile(path.join(checkout, "notes.md"), "# notes\n");

    const selection = await selectChanges(checkout);

    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["package.json"].content, '{"name":"fixture"}\n');
    assert.equal(byPath["package.json"].contentRead, true);
    assert.equal(byPath["notes.md"].content, null);
    assert.equal(byPath["notes.md"].contentRead, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reports a path with staged and unstaged edits once against HEAD", async () => {
  const { root, checkout, git } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    git("add", "--", "kept.py");
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\nthree\n");
    await writeFile(path.join(checkout, "staged.txt"), "staged\nadded\n");
    git("add", "--", "staged.txt");

    const selection = await selectChanges(checkout);
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));

    assert.equal(byPath["kept.py"].status, "both");
    assert.match(byPath["kept.py"].patch, /^\+two$/m);
    assert.match(byPath["kept.py"].patch, /^\+three$/m);
    assert.equal(byPath["kept.py"].content, null);
    assert.equal(byPath["staged.txt"].status, "staged");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("returns the patch without retaining content for a modified tracked file", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");

    const [input] = (await selectChanges(checkout)).inputs;

    assert.match(input.patch, /^diff --git a\/kept\.py b\/kept\.py\n/);
    assert.equal(
      input.patch.split("\n").slice(2).join("\n"),
      "--- a/kept.py\n+++ b/kept.py\n@@ -1 +1,2 @@\n one\n+two\n",
    );
    assert.equal(input.content, null);
    assert.equal(input.excluded, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reports an unreadable tracked file as an excluded entry", async (t) => {
  const { root, checkout } = await fixture();
  const target = path.join(checkout, "kept.py");
  try {
    await writeFile(target, "one\ntwo\n");
    await chmod(target, 0o000);
    let readable = true;
    try {
      await readFile(target);
    } catch {
      readable = false;
    }
    if (readable) t.skip("runner can read files with mode 0o000 (likely root); nothing observed to assert");
    const selection = await selectChanges(checkout);
    const [input] = selection.inputs;

    assert.equal(input.path, "kept.py");
    assert.equal(input.patch, null);
    assert.equal(input.content, null);
    assert.match(input.excluded, /^unreadable: /);
  } finally {
    await chmod(target, 0o644);
    await rm(root, { recursive: true, force: true });
  }
});

test("excludes binary content for tracked and untracked files", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "on\0e\n");
    await writeFile(path.join(checkout, "fresh.bin"), "x\0y\n");

    const selection = await selectChanges(checkout);
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));

    assert.equal(byPath["kept.py"].status, "unstaged");
    assert.equal(byPath["kept.py"].patch, null);
    assert.equal(byPath["kept.py"].content, null);
    assert.equal(byPath["kept.py"].excluded, "binary");
    assert.equal(byPath["fresh.bin"].status, "untracked");
    assert.equal(byPath["fresh.bin"].patch, null);
    assert.equal(byPath["fresh.bin"].content, null);
    assert.equal(byPath["fresh.bin"].excluded, "binary");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("excludes oversized content", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "x".repeat(1024 * 1024 + 1));

    const selection = await selectChanges(checkout);
    const [input] = selection.inputs;

    assert.equal(input.path, "kept.py");
    assert.equal(input.status, "unstaged");
    assert.equal(input.patch, null);
    assert.equal(input.content, null);
    assert.equal(input.excluded, "too large");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reports both sides of a detected rename", async () => {
  const { root, checkout, git } = await fixture();
  try {
    await mkdir(path.join(checkout, "nested"));
    await writeFile(path.join(checkout, "nested", "moved.py"), "one\n");
    git("add", "--", "nested/moved.py");
    git("rm", "-q", "--cached", "--", "kept.py");
    await rm(path.join(checkout, "kept.py"));

    const selection = await selectChanges(checkout);
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));

    assert.equal(byPath["kept.py"].status, "deleted");
    assert.equal(byPath["kept.py"].content, null);
    assert.equal(byPath["nested/moved.py"].status, "staged");
    assert.equal(byPath["nested/moved.py"].content, null);
    assert.match(byPath["nested/moved.py"].patch, /^\+\+\+ b\/nested\/moved\.py$/m);
    assert.match(byPath["kept.py"].patch, /^deleted file mode/m);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("leaves the index and working tree byte-identical", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    const before = {
      index: await readFile(path.join(checkout, ".git", "index")),
      work: await readFile(path.join(checkout, "kept.py")),
    };

    await selectChanges(checkout);

    assert.deepEqual(
      { index: await readFile(path.join(checkout, ".git", "index")), work: await readFile(path.join(checkout, "kept.py")) },
      before,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("fails outside a Git repository", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-empty-"));
  try {
    await assert.rejects(() => selectChanges(root), /not a Git repository/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("refuses a bare repository", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-selection-bare-"));
  const bare = path.join(root, "bare.git");
  execFileSync("git", ["init", "--template=", "-q", "--bare", bare], { env: GIT_ENV });
  try {
    await assert.rejects(() => selectChanges(bare), /not a work tree of a Git repository/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reviews a checkout whose config sets core.fsmonitor because the constrained invocation overrides it", async () => {
  const { root, checkout, git } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    git("config", "core.fsmonitor", "touch fsmonitor-ran");

    // when
    const selection = await selectChanges(checkout);

    // then
    assert.deepEqual(selection.inputs.map((input) => input.path), ["kept.py"]);
    assert.equal(existsSync(path.join(checkout, "fsmonitor-ran")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("anchors selection and downstream lookups on the top level from a subdirectory", async () => {
  const { root, checkout, git } = await fixture();
  try {
    // given
    await mkdir(path.join(checkout, "app"));
    await writeFile(path.join(checkout, "app", "route.ts"), "export function routeHandler() {\n  return 1;\n}\n");
    await writeFile(path.join(checkout, "caller.ts"), 'import { routeHandler } from "./app/route.js";\n\nrouteHandler();\n');
    await writeFile(path.join(checkout, "AGENTS.md"), "# Rules\n\nComments are not allowed by default.\n");
    await writeFile(path.join(checkout, "package.json"), JSON.stringify({ scripts: { check: "node scripts/check.ts" } }));
    git("add", "--", "app/route.ts", "caller.ts", "AGENTS.md", "package.json");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "app");
    await writeFile(path.join(checkout, "app", "route.ts"), "export function routeHandler() {\n  return 2;\n}\n");
    await writeFile(path.join(checkout, "root-untracked.txt"), "untracked\n");

    // when
    const selection = await selectChanges(path.join(checkout, "app"));

    // then
    assert.equal(selection.topLevel, await realpath(checkout));
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.deepEqual(Object.keys(byPath).sort(), ["app/route.ts", "root-untracked.txt"]);
    assert.equal(byPath["app/route.ts"].status, "unstaged");
    assert.equal(byPath["app/route.ts"].content, null);
    assert.match(byPath["app/route.ts"].patch, /^\+  return 2;$/m);
    assert.equal(byPath["root-untracked.txt"].status, "untracked");

    assert.equal(await commentRulePresent(selection.topLevel), true);
    const commands = await projectCommandFacts(selection.inputs, selection.topLevel);
    assert.ok(
      commands.commands.some((fact) => fact.command === "npm run check" && fact.where.includes("package.json")),
    );
    const traced = await definitionReferences(selection.topLevel, [
      { path: "app/route.ts", name: "routeHandler", line: 1 },
    ]);
    assert.deepEqual(traced[0]?.references, [
      { path: "caller.ts", line: 1 },
      { path: "caller.ts", line: 3 },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("passes raw Git names through unchanged", async () => {
  const { root, checkout, git } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, '"lead".txt'), "lead\n");
    git("add", "--", '"lead".txt');
    await writeFile(path.join(checkout, "has space.txt"), "spaces\n");
    await writeFile(path.join(checkout, '"verbatim"'), "paired\n");
    await writeFile(path.join(checkout, '"quoted".txt'), "quoted\n");

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.deepEqual(Object.keys(byPath).sort(), ['"lead".txt', '"quoted".txt', '"verbatim"', "has space.txt"]);
    assert.equal(byPath['"lead".txt'].status, "staged");
    assert.equal(byPath['"lead".txt'].content, null);
    assert.equal(byPath['"quoted".txt'].status, "untracked");
    assert.equal(byPath['"verbatim"'].content, null);
    assert.equal(byPath['"verbatim"'].contentRead, true);
    assert.equal(byPath["has space.txt"].status, "untracked");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("keeps rename sides distinct for raw names", async () => {
  const { root, checkout, git } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "src file.txt"), "moved\n");
    git("add", "--", "src file.txt");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "src");
    git("mv", "src file.txt", 'dst "quoted".txt');

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.deepEqual(Object.keys(byPath).sort(), ['dst "quoted".txt', "src file.txt"]);
    assert.equal(byPath["src file.txt"].status, "deleted");
    assert.equal(byPath["src file.txt"].content, null);
    assert.match(byPath["src file.txt"].patch, /^deleted file mode/m);
    assert.equal(byPath['dst "quoted".txt'].status, "staged");
    assert.equal(byPath['dst "quoted".txt'].content, null);
    assert.match(byPath['dst "quoted".txt'].patch, /^new file mode/m);
    assert.match(byPath['dst "quoted".txt'].patch, /^\+moved$/m);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("delivers staged and unstaged sections for one file when the net diff against HEAD is empty", async () => {
  const { root, checkout, git } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "kept.py"), "one\n# alpha\n");
    git("add", "--", "kept.py");
    await writeFile(path.join(checkout, "kept.py"), "one\n");

    // when
    const selection = await selectChanges(checkout);

    // then
    const [input] = selection.inputs;
    assert.equal(input.path, "kept.py");
    assert.equal(input.status, "both");
    assert.equal(input.content, null);
    const patch = input.patch ?? "";
    const stagedAt = patch.indexOf("[staged: index against HEAD]");
    const unstagedAt = patch.indexOf("[unstaged: worktree against index]");
    assert.ok(stagedAt >= 0, "patch carries a staged section label");
    assert.ok(unstagedAt > stagedAt, "patch carries an unstaged section label after the staged one");
    assert.match(patch, /^\+# alpha$/m);
    assert.match(patch, /^-# alpha$/m);
    assert.deepEqual(addedCommentLocations("kept.py", patch), [
      { path: "kept.py", line: 2, text: "# alpha" },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reads content exactly at the size limit without tripping the read-byte budget", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    const atLimit = "y".repeat(1024 * 1024);
    await writeFile(path.join(checkout, "kept.py"), atLimit);

    // when
    const budget = preflightBudget();
    const selection = await selectChanges(checkout, budget);

    // then
    const [input] = selection.inputs;
    assert.equal(input.path, "kept.py");
    assert.equal(input.content, null);
    assert.equal(input.excluded, null);
    assert.equal(budget.readBytes, 1024 * 1024, String(budget.readBytes));
    assert.deepEqual(budget.omissions, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("excludes an untracked symlink pointing outside the checkout", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    await writeFile(path.join(root, "outside.txt"), "outside secret\n");
    await symlink(path.join(root, "outside.txt"), path.join(checkout, "escape.txt"));

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["escape.txt"].content, null);
    assert.equal(byPath["escape.txt"].excluded, "outside checkout");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("excludes a tracked file replaced by a symlink pointing outside the checkout", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    await writeFile(path.join(root, "outside.txt"), "outside secret\n");
    await rm(path.join(checkout, "kept.py"));
    await symlink(path.join(root, "outside.txt"), path.join(checkout, "kept.py"));

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["kept.py"].content, null);
    assert.equal(byPath["kept.py"].excluded, "outside checkout");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reads an untracked symlink that resolves inside the checkout", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "notes.md"), "inner\n");
    await symlink("notes.md", path.join(checkout, "alias.md"));

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["alias.md"].content, null);
    assert.equal(byPath["alias.md"].contentRead, true);
    assert.equal(byPath["alias.md"].excluded, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects a fifo without opening it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-selection-helper-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  try {
    execFileSync("mkfifo", [path.join(checkout, "pipe")]);
    const result = await boundedCheckoutRead(checkout, "pipe", 1024 * 1024);
    assert.deepEqual(result, { kind: "rejected", reason: "not a regular file" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects a directory target", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-selection-helper-"));
  const checkout = path.join(root, "checkout");
  await mkdir(path.join(checkout, "sub"), { recursive: true });
  try {
    const result = await boundedCheckoutRead(checkout, "sub", 1024 * 1024);
    assert.deepEqual(result, { kind: "rejected", reason: "not a regular file" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("selects staged, staged-deleted, renamed, and edited files before the first commit", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-selection-nocommit-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  const git = (...args) =>
    execFileSync("git", ["--no-optional-locks", ...args], {
      cwd: checkout,
      env: GIT_ENV,
      encoding: "utf8",
    });
  git("init", "--template=", "-q", "-b", "main");
  try {
    // given
    await writeFile(path.join(checkout, "staged-only.txt"), "staged\n");
    git("add", "--", "staged-only.txt");
    await writeFile(path.join(checkout, "gone.txt"), "content\n");
    git("add", "--", "gone.txt");
    await rm(path.join(checkout, "gone.txt"));
    await writeFile(path.join(checkout, "a.txt"), "moved\n");
    git("add", "--", "a.txt");
    git("mv", "a.txt", "b.txt");
    await writeFile(path.join(checkout, "w.py"), "edit\n");
    git("add", "--", "w.py");
    await writeFile(path.join(checkout, "w.py"), "edited\n");

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.deepEqual(Object.keys(byPath).sort(), ["b.txt", "gone.txt", "staged-only.txt", "w.py"]);
    assert.equal(byPath["staged-only.txt"].status, "staged");
    assert.match(
      byPath["staged-only.txt"].patch,
      /^\[staged: index against the empty tree \(no commit yet\)\]\ndiff --git a\/staged-only\.txt/m,
    );
    assert.match(byPath["staged-only.txt"].patch, /^\+staged$/m);
    assert.equal(byPath["gone.txt"].status, "deleted");
    assert.match(byPath["gone.txt"].patch, /^\[staged: index against the empty tree \(no commit yet\)\]/m);
    assert.match(byPath["gone.txt"].patch, /^\[unstaged: worktree against index\]/m);
    assert.match(byPath["gone.txt"].patch, /^\+content$/m);
    assert.equal(byPath["b.txt"].status, "staged");
    assert.equal(byPath["b.txt"].content, null);
    assert.match(byPath["b.txt"].patch, /^\+moved$/m);
    assert.equal(byPath["w.py"].status, "both");
    assert.match(byPath["w.py"].patch, /^\[staged: index against the empty tree \(no commit yet\)\]/m);
    assert.match(byPath["w.py"].patch, /^\+edit$/m);
    assert.match(byPath["w.py"].patch, /^-edit$/m);
    assert.match(byPath["w.py"].patch, /^\+edited$/m);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("withOmissions appends budget lines to a result", () => {
  assert.equal(withOmissions("head", []), "head");
  assert.equal(
    withOmissions("head", ["Preflight budget reached: selection covered 3 of 9 changed paths."]),
    "head\nPreflight budget reached: selection covered 3 of 9 changed paths.",
  );
});

test("selection cut by the git budget keeps untracked classification and names the omission", async () => {
  const { root, checkout, git, commit } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "a.py"), "one\n");
    await writeFile(path.join(checkout, "b.py"), "two\n");
    await writeFile(path.join(checkout, "c.py"), "three\n");
    git("add", "--", "a.py", "b.py", "c.py");
    commit("more");
    await writeFile(path.join(checkout, "a.py"), "one!\n");
    await writeFile(path.join(checkout, "b.py"), "two!\n");
    await writeFile(path.join(checkout, "c.py"), "three!\n");
    await writeFile(path.join(checkout, "new.txt"), "added\n");

    // when
    const budget = preflightBudget(3);
    const selection = await selectChanges(checkout, budget);

    // then
    assert.deepEqual(
      selection.inputs.map((input) => [input.path, input.status, input.patch, input.content, input.contentRead, input.excluded]),
      [
        ["a.py", "unstaged", null, null, undefined, null],
        ["b.py", "unstaged", null, null, undefined, null],
        ["c.py", "unstaged", null, null, undefined, null],
        ["new.txt", "untracked", null, null, true, null],
      ],
    );
    assert.equal(budget.gitInvocations, 3, String(budget.gitInvocations));
    assert.deepEqual(budget.omissions, [
      "Preflight budget reached: selection covered 0 of 4 changed paths.",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the preflight stops at the aggregate git budget and names the omission", async () => {
  const { root, checkout, git, commit } = await fixture();
  try {
    // given
    const fileCount = 260;
    for (let index = 0; index < fileCount; index += 1) {
      await writeFile(path.join(checkout, `mod_${index}.py`), `def fn_${index}(value):\n    return value - 1\n`);
    }
    git("add", "--", ...Array.from({ length: fileCount }, (_, index) => `mod_${index}.py`));
    commit("modules");
    for (let index = 0; index < fileCount; index += 1) {
      await writeFile(path.join(checkout, `mod_${index}.py`), `def fn_${index}(value):\n    return value + 1\n`);
    }

    // when
    const budget = preflightBudget();
    const selection = await selectChanges(checkout, budget);
    const definitions = selection.inputs.flatMap((input) =>
      input.patch === null ? [] : changedDefinitionLocations(input.path, input.patch),
    );
    const traced = await definitionReferences(selection.topLevel, definitions, budget);
    planBatches(selection.inputs, traced, 20_000, budget);

    // then
    assert.ok(budget.gitInvocations <= MAX_PREFLIGHT_GIT_INVOCATIONS, String(budget.gitInvocations));
    assert.equal(budget.gitInvocations, MAX_PREFLIGHT_GIT_INVOCATIONS, String(budget.gitInvocations));
    assert.equal(budget.fileReads, fileCount, String(budget.fileReads));
    const searched = MAX_PREFLIGHT_GIT_INVOCATIONS - (fileCount + 3);
    assert.deepEqual(budget.omissions, [
      `Preflight budget reached: reference search covered ${searched} of ${fileCount} changed definitions.`,
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an aborted signal stops selection before any git work", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    const budget = preflightBudget();
    const controller = new AbortController();
    controller.abort();

    // when
    const selection = await selectChanges(checkout, budget, controller.signal);

    // then
    assert.deepEqual(selection.inputs, []);
    assert.equal(budget.gitInvocations, 0);
    assert.ok(budget.omissions.some((line) => /aborted/.test(line)), budget.omissions);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an aborted signal stops the reference search and names the omission", async () => {
  const { root, checkout, git, commit } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "a.py"), "def fn_one():\n    return 1\n");
    git("add", "--", "a.py");
    commit("base");
    await writeFile(path.join(checkout, "a.py"), "def fn_one():\n    return 2\n");
    const budget = preflightBudget();
    const controller = new AbortController();
    controller.abort();

    // when
    const traced = await definitionReferences(checkout, [{ path: "a.py", name: "fn_one", line: 1 }], budget, controller.signal);

    // then
    assert.deepEqual(traced[0].references, []);
    assert.equal(budget.gitInvocations, 0);
    assert.ok(budget.omissions.some((line) => /aborted/.test(line) && /reference search/.test(line)), budget.omissions);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the untracked classification stops at the file-read budget and names the omission", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    const fileCount = 12;
    for (let index = 0; index < fileCount; index += 1) {
      await writeFile(path.join(checkout, `u${String(index).padStart(2, "0")}.txt`), `content ${index}\n`);
    }

    // when
    const budget = preflightBudget(MAX_PREFLIGHT_GIT_INVOCATIONS, 5);
    const selection = await selectChanges(checkout, budget);

    // then
    assert.equal(budget.fileReads, 5, String(budget.fileReads));
    assert.deepEqual(budget.omissions, [
      "Preflight budget reached: file reads covered 5 of 12 changed paths.",
    ]);
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.deepEqual(Object.keys(byPath).sort(), Array.from({ length: fileCount }, (_, index) => `u${String(index).padStart(2, "0")}.txt`));
    assert.equal(byPath["u00.txt"].content, null);
    assert.equal(byPath["u00.txt"].contentRead, true);
    assert.equal(byPath["u00.txt"].excluded, null);
    assert.equal(byPath["u04.txt"].content, null);
    assert.equal(byPath["u04.txt"].contentRead, true);
    assert.equal(byPath["u05.txt"].status, "untracked");
    assert.equal(byPath["u05.txt"].patch, null);
    assert.equal(byPath["u05.txt"].content, null);
    assert.equal(byPath["u05.txt"].excluded, "not read: preflight file budget reached");
    assert.equal(byPath["u11.txt"].patch, null);
    assert.equal(byPath["u11.txt"].content, null);
    assert.equal(byPath["u11.txt"].excluded, "not read: preflight file budget reached");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the read-byte budget stops a read before it starts and names the omission", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    const payload = "x".repeat(100);
    for (const name of ["a.txt", "b.txt", "c.txt"]) {
      await writeFile(path.join(checkout, name), payload);
    }

    // when
    const budget = preflightBudget(MAX_PREFLIGHT_GIT_INVOCATIONS, MAX_PREFLIGHT_FILE_READS, 200);
    const selection = await selectChanges(checkout, budget);

    // then
    assert.equal(budget.fileReads, 2, String(budget.fileReads));
    assert.equal(budget.readBytes, 200, String(budget.readBytes));
    assert.deepEqual(budget.omissions, [
      "Preflight budget reached: the read-byte budget stopped content reads after 2 of 3 changed paths.",
    ]);
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["a.txt"].content, null);
    assert.equal(byPath["a.txt"].contentRead, true);
    assert.equal(byPath["a.txt"].excluded, null);
    assert.equal(byPath["b.txt"].content, null);
    assert.equal(byPath["b.txt"].contentRead, true);
    assert.equal(byPath["b.txt"].excluded, null);
    assert.equal(byPath["c.txt"].content, null);
    assert.equal(byPath["c.txt"].excluded, "not read: preflight read-byte budget reached");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("retains content only where a consumer needs it: manifest files keep it, other tracked files do not", async () => {
  const { root, checkout, git, commit } = await fixture();
  try {
    // given
    await writeFile(path.join(checkout, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
    git("add", "--", "package.json");
    commit("manifest");
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");
    await writeFile(path.join(checkout, "package.json"), JSON.stringify({ scripts: { test: "node --test all" } }));
    await writeFile(path.join(checkout, "makefile"), "check:\n\tnode scripts/check.py\n");

    // when
    const selection = await selectChanges(checkout);

    // then
    const byPath = Object.fromEntries(selection.inputs.map((input) => [input.path, input]));
    assert.equal(byPath["kept.py"].content, null);
    assert.equal(byPath["package.json"].status, "unstaged");
    assert.equal(byPath["package.json"].content, JSON.stringify({ scripts: { test: "node --test all" } }));
    assert.equal(byPath["makefile"].status, "untracked");
    assert.equal(byPath["makefile"].content, "check:\n\tnode scripts/check.py\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the registered tool returns the budget omission with no child and no clean no-changes outcome when every input went unread", async () => {
  const { root, checkout } = await fixture();
  try {
    // given
    const fileCount = 401;
    for (let index = 0; index < fileCount; index += 1) {
      await writeFile(path.join(checkout, `blob${index}.bin`), "x\0y\n");
    }
    const { default: localReviewerPlugin } = await import("../dist/index.js");
    let reviewTool;
    await localReviewerPlugin.setup({
      location: { directory: checkout },
      session: {
        get: async () => {
          throw new Error("no session lookup may precede the zero-child return");
        },
        create: async () => {
          throw new Error("no child session may be created for an all-unread diff");
        },
      },
      tool: {
        hook: async () => {},
        transform: async (edit) => edit({ add: (definition) => { reviewTool = definition; } }),
      },
      shell: { hook: async () => {} },
    });
    assert.equal(typeof reviewTool.execute, "function");

    // when
    const result = await reviewTool.execute({}, { sessionID: "caller-1", signal: new AbortController().signal });

    // then
    assert.ok(
      result.content.includes("Preflight budget reached: file reads covered 400 of 401 changed paths."),
      result.content,
    );
    assert.ok(result.content.includes("Nothing was reviewed: every changed input was excluded."), result.content);
    assert.equal(
      result.content.includes("Nothing to review: there are no staged, unstaged, or untracked changes."),
      false,
      result.content,
    );
    assert.equal(result.content.includes("The review found no defects"), false, result.content);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
