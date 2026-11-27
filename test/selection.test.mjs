import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { selectChanges } = await import("../dist/review-selection.js");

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
    assert.equal(byPath["kept.py"].content, "one\ntwo\nthree\n");
    assert.equal(byPath["staged.txt"].status, "staged");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("returns patch and full content for a modified tracked file", async () => {
  const { root, checkout } = await fixture();
  try {
    await writeFile(path.join(checkout, "kept.py"), "one\ntwo\n");

    const [input] = (await selectChanges(checkout)).inputs;

    assert.match(input.patch, /^diff --git a\/kept\.py b\/kept\.py\n/);
    assert.equal(
      input.patch.split("\n").slice(2).join("\n"),
      "--- a/kept.py\n+++ b/kept.py\n@@ -1 +1,2 @@\n one\n+two\n",
    );
    assert.equal(input.content, "one\ntwo\n");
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
    assert.equal(byPath["nested/moved.py"].content, "one\n");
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
