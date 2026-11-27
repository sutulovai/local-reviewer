import assert from "node:assert/strict";
import { test } from "node:test";

const { abortedReviewResult, emptyReviewResult, REVIEW_FAILURE_ADVICE } = await import("../dist/review-limits.js");
const { patchesOverBudget, MAX_TOTAL_PATCH_CHARS } = await import("../dist/review-prompt.js");

function input(path, patch) {
  return { path, status: "unstaged", patch, content: null, excluded: null };
}

test("the total patch budget constant is 200000 characters", () => {
  assert.equal(MAX_TOTAL_PATCH_CHARS, 200_000);
});

test("patches fitting the limit exactly stay included", () => {
  const inputs = [input("a.ts", "x".repeat(60)), input("b.py", "y".repeat(40))];
  assert.deepEqual([...patchesOverBudget(inputs, 100)], []);
});

test("omits the first patch that would cross the limit; later smaller patches are still considered", () => {
  const inputs = [input("a.ts", "x".repeat(60)), input("b.py", "y".repeat(41)), input("c.py", "z".repeat(1))];
  assert.deepEqual([...patchesOverBudget(inputs, 100)], ["b.py"]);
});

test("a patch larger than the whole limit is omitted; content-only inputs and later smaller patches are still considered", () => {
  const huge = input("big.ts", "x".repeat(101));
  const contentOnly = input("notes.md", null);
  const later = input("small.py", "y".repeat(3));
  assert.deepEqual([...patchesOverBudget([huge, contentOnly, later], 100)], ["big.ts"]);
});

test("an aborted review result states the cause and lists every input that was going to be reviewed", () => {
  const result = abortedReviewResult("Review timed out after 600000 ms.", [
    input("a.ts", "x"),
    { path: "b.bin", status: "untracked", patch: null, content: null, excluded: "binary" },
  ]);
  assert.deepEqual(result, {
    content: [
      "Review timed out after 600000 ms.",
      "Inputs the review was going to cover:",
      "- a.ts (unstaged)",
      "- b.bin (untracked)",
      REVIEW_FAILURE_ADVICE,
    ].join("\n"),
  });
});

test("an aborted review result without inputs still states the cause", () => {
  const result = abortedReviewResult("Review failed: boom", []);
  assert.deepEqual(result, {
    content: ["Review failed: boom", "Inputs the review was going to cover:", REVIEW_FAILURE_ADVICE].join("\n"),
  });
});

test("a timeout result ends with the instruction not to review the changes itself", () => {
  const result = abortedReviewResult("Review timed out after 600000 ms and was stopped.", [input("a.ts", "x")]);
  assert.ok(result.content.endsWith(REVIEW_FAILURE_ADVICE));
});

test("an error result ends with the instruction not to review the changes itself", () => {
  const result = abortedReviewResult("Review failed: boom", []);
  assert.ok(result.content.endsWith(REVIEW_FAILURE_ADVICE));
});

test("an empty-report result ends with the instruction not to review the changes itself", () => {
  const result = emptyReviewResult();
  assert.ok(result.content.startsWith("Review produced no report."));
  assert.ok(result.content.endsWith(REVIEW_FAILURE_ADVICE));
});

test("a timeout result opens with the coverage line", () => {
  const result = abortedReviewResult("Review timed out after 600000 ms and was stopped.", [input("a.ts", "x")], "Coverage: 1 changed path, 1 offered with its patch, 0 listed without one. 1 batch.");
  assert.equal(result.content.split("\n")[0], "Coverage: 1 changed path, 1 offered with its patch, 0 listed without one. 1 batch.");
  assert.ok(result.content.endsWith(REVIEW_FAILURE_ADVICE));
});

test("a failure result opens with the coverage line", () => {
  const result = abortedReviewResult("Review failed: boom", [input("a.ts", "x")], "Coverage: 1 changed path, 1 offered with its patch, 0 listed without one. 1 batch.");
  assert.equal(result.content.split("\n")[0], "Coverage: 1 changed path, 1 offered with its patch, 0 listed without one. 1 batch.");
});

test("a failure result without a coverage line keeps its shape", () => {
  const result = abortedReviewResult("Review failed: boom", []);
  assert.equal(result.content.split("\n")[0], "Review failed: boom");
});
