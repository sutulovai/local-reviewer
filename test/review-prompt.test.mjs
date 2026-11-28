import assert from "node:assert/strict";
import { test } from "node:test";

const { reviewPrompt, batchReviewPrompt } = await import("../dist/review-prompt.js");

const LIMIT_COMMENT = {
  path: "src/export.ts",
  line: 7,
  text: "known limitation: at most 100 entries; revisit when the UI supports pagination",
};
const PLAIN_COMMENT = { path: "src/export.ts", line: 3, text: "validate the input first" };

function input(path) {
  return { path, status: "unstaged", patch: "+code", content: null, excluded: null };
}

function batch(paths) {
  return { name: "src", inputs: paths.map(input), context: [], omitted: new Set() };
}

test("the prompt lists limit candidates under their own heading with the revisit rule", () => {
  const prompt = reviewPrompt([], [PLAIN_COMMENT, LIMIT_COMMENT], []);
  const commentsAt = prompt.indexOf("Added comment lines (facts from the diffs):");
  const candidatesAt = prompt.indexOf("Documented-limit candidates (facts from the diffs):");
  assert.ok(candidatesAt > commentsAt);
  assert.ok(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`));
  assert.ok(prompt.includes("meets that revisit condition"));
  assert.ok(prompt.includes("do not report the limit as a defect"));
  assert.ok(prompt.includes("## Notes (not findings)"));
});

test("the prompt has no limit-candidate heading when no comment is a candidate", () => {
  const prompt = reviewPrompt([], [PLAIN_COMMENT], []);
  assert.equal(prompt.includes("Documented-limit candidates"), false);
});

test("the batch prompt lists only the limit candidates of its own paths", () => {
  const otherBatchLimit = { path: "src/other.ts", line: 2, text: "limits concurrency to 4; revisit when the quota doubles" };
  const prompt = batchReviewPrompt(batch(["src/export.ts"]), 1, 2, [PLAIN_COMMENT, LIMIT_COMMENT, otherBatchLimit], [], []);
  assert.ok(prompt.includes(`- ${LIMIT_COMMENT.path}:${LIMIT_COMMENT.line}: ${LIMIT_COMMENT.text}`));
  assert.equal(prompt.includes("src/other.ts:2"), false);
});

test("the diff prompts count a failing project command as a finding", () => {
  const rule = "A command the project defines (build, lint, test, migration) that fails after the change is also a finding: name the command and the file that makes it fail";
  assert.ok(reviewPrompt([], [], []).includes(rule));
  assert.ok(batchReviewPrompt({ name: "a", inputs: [], context: [], omitted: new Set() }, 1, 1, [], [], []).includes(rule));
});

test("the prompts forbid writing a secret's value into the report", () => {
  const rule = "When a changed file holds a credential, token or key, report its path and line and never write its value";
  assert.ok(reviewPrompt([], [], []).includes(rule));
  assert.ok(batchReviewPrompt({ name: "a", inputs: [], context: [], omitted: new Set() }, 1, 1, [], [], []).includes(rule));
});
