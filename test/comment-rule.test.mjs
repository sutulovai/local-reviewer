import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { commentRulePresent, requiresCommentReason } = await import("../dist/comment-rule.js");

async function treeRoot(files) {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-comment-rule-"));
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  return root;
}

async function ruleIn(files) {
  const root = await treeRoot(files);
  try {
    return await commentRulePresent(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const REASON_RULE = [
  "## Comments are not allowed by default",
  "",
  "- A comment is permitted only when it names why it exists with one of these tags: `WORKAROUND:`, `EXTERNAL:`.",
].join("\n");

test("an instruction file requiring a reason for comments sets the rule", async () => {
  assert.equal(await ruleIn({ "AGENTS.md": REASON_RULE }), true);
});

test("CLAUDE.md and GEMINI.md are read as instruction files too", async () => {
  assert.equal(await ruleIn({ "CLAUDE.md": REASON_RULE }), true);
  assert.equal(await ruleIn({ "GEMINI.md": REASON_RULE }), true);
});

test("a repository without any instruction file sets no rule", async () => {
  assert.equal(await ruleIn({ "src/a.ts": "// x" }), false);
});

test("an instruction file that mentions comments without requiring a reason sets no rule", async () => {
  const text = "Write clear comments in the code and keep the README current.";
  assert.equal(await ruleIn({ "AGENTS.md": text }), false);
});

test("a file without the word comment sets no rule even with a reason phrase", async () => {
  assert.equal(requiresCommentReason("Every line needs a reason tag."), false);
});

test("every accepted reason phrase sets the rule case-insensitively", () => {
  const phrases = ["reason tag", "must say why", "states why", "why it exists", "no comment", "comments are not allowed"];
  for (const phrase of phrases) {
    assert.equal(requiresCommentReason(`Comments: ${phrase.toUpperCase()}`), true, phrase);
  }
});

test("the word comment alone sets no rule", () => {
  assert.equal(requiresCommentReason("Comments follow the style guide."), false);
});

test("an instruction file symlinked from outside the checkout sets no rule", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-comment-rule-"));
  const outside = await mkdtemp(path.join(tmpdir(), "local-reviewer-comment-rule-out-"));
  try {
    await writeFile(path.join(outside, "AGENTS.md"), REASON_RULE);
    await symlink(path.join(outside, "AGENTS.md"), path.join(root, "AGENTS.md"));
    assert.equal(await commentRulePresent(root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("an instruction file symlinked to a file inside the checkout still sets the rule", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-comment-rule-"));
  try {
    await mkdir(path.join(root, "rules"), { recursive: true });
    await writeFile(path.join(root, "rules", "AGENTS.md"), REASON_RULE);
    await symlink(path.join(root, "rules", "AGENTS.md"), path.join(root, "AGENTS.md"));
    assert.equal(await commentRulePresent(root), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an instruction file that is a directory sets no rule", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-comment-rule-"));
  try {
    await mkdir(path.join(root, "AGENTS.md"));
    assert.equal(await commentRulePresent(root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an instruction file above the read limit sets no rule", async () => {
  assert.equal(await ruleIn({ "AGENTS.md": `${REASON_RULE}\n${"x".repeat(1024 * 1024)}` }), false);
});
