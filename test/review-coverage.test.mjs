import assert from "node:assert/strict";
import { test } from "node:test";

const { coverageCounts, coverageLine, composeDiffResult } = await import("../dist/review-coverage.js");

function input(path, patch, extras = {}) {
  return { path, status: "unstaged", patch, content: null, excluded: null, ...extras };
}

test("coverage counts every input as offered when every patch fits the budget", () => {
  const inputs = [input("a.ts", "x".repeat(60)), input("b.py", "y".repeat(40))];
  assert.deepEqual(coverageCounts(inputs), { total: 2, offered: 2, withoutPatch: 0, reasons: {} });
});

test("coverage counts a patch dropped by the size limit under the size limit", () => {
  const inputs = [input("small.ts", "x".repeat(90)), input("big.ts", "y".repeat(101))];
  const counts = coverageCounts(inputs, 100);
  assert.deepEqual(counts, {
    total: 2,
    offered: 1,
    withoutPatch: 1,
    reasons: { "by the size limit": 1 },
  });
});

test("coverage counts a binary input under binary", () => {
  const inputs = [input("blob.bin", null, { status: "untracked", excluded: "binary" })];
  assert.deepEqual(coverageCounts(inputs), { total: 1, offered: 0, withoutPatch: 1, reasons: { binary: 1 } });
});

test("coverage counts an oversized input under too large", () => {
  const inputs = [input("huge.log", null, { status: "untracked", excluded: "too large" })];
  assert.deepEqual(coverageCounts(inputs), {
    total: 1,
    offered: 0,
    withoutPatch: 1,
    reasons: { "too large": 1 },
  });
});

test("coverage groups every unreadable errno under unreadable", () => {
  const inputs = [
    input("gone.ts", null, { excluded: "unreadable: EACCES" }),
    input("locked.ts", null, { excluded: "unreadable: EMFILE" }),
  ];
  assert.deepEqual(coverageCounts(inputs), {
    total: 2,
    offered: 0,
    withoutPatch: 2,
    reasons: { unreadable: 2 },
  });
});

test("coverage passes an unrecognized exclusion reason through verbatim", () => {
  const inputs = [input("odd.ts", null, { excluded: "some reason" })];
  assert.deepEqual(coverageCounts(inputs), {
    total: 1,
    offered: 0,
    withoutPatch: 1,
    reasons: { "some reason": 1 },
  });
});

test("coverage counts an untracked input given in full as offered", () => {
  const inputs = [input("notes.md", null, { status: "untracked", content: "# Notes" })];
  assert.deepEqual(coverageCounts(inputs), { total: 1, offered: 1, withoutPatch: 0, reasons: {} });
});

test("coverage counts an untracked input with no content under no content", () => {
  const inputs = [input("notes.md", null, { status: "untracked" })];
  assert.deepEqual(coverageCounts(inputs), { total: 1, offered: 0, withoutPatch: 1, reasons: { "no content": 1 } });
});

test("the coverage line matches the stated format for the large-diff case", () => {
  const line = coverageLine(
    { total: 737, offered: 1, withoutPatch: 736, reasons: { "by the size limit": 736 } },
    1,
  );
  assert.equal(line, "Coverage: 737 changed paths, 1 offered with its patch, 736 listed without one (736 by the size limit). 1 batch.");
});

test("the coverage line states plural counts, every non-zero reason, and the batch count", () => {
  const line = coverageLine(
    { total: 5, offered: 3, withoutPatch: 2, reasons: { binary: 1, "too large": 1 } },
    1,
  );
  assert.equal(line, "Coverage: 5 changed paths, 3 offered with their patch, 2 listed without one (1 binary, 1 too large). 1 batch.");
});

test("the coverage line omits the reason breakdown when nothing was listed without a patch", () => {
  const line = coverageLine({ total: 2, offered: 2, withoutPatch: 0, reasons: {} }, 1);
  assert.equal(line, "Coverage: 2 changed paths, 2 offered with their patch, 0 listed without one. 1 batch.");
});

test("the coverage line pluralizes batches above one", () => {
  const line = coverageLine({ total: 2, offered: 2, withoutPatch: 0, reasons: {} }, 3);
  assert.equal(line, "Coverage: 2 changed paths, 2 offered with their patch, 0 listed without one. 3 batches.");
});

function offeredAndOmitted(offeredCount, omittedCount) {
  const inputs = [input("offered.ts", "x".repeat(150))];
  for (let index = 0; index < omittedCount; index += 1) {
    inputs.push(input(`omitted-${index}.ts`, "y".repeat(199900)));
  }
  return inputs.slice(0, offeredCount + omittedCount);
}

const ONE_FINDING_REPORT = [
  "Review: one defect found in the request path.",
  "",
  "1. src/offered.ts:12 removes the deadline guard, so a stalled request never rejects and no error reaches the caller.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

test("one file reviewed in a large diff: the result opens with the coverage line and the finding count follows it", () => {
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], [], offeredAndOmitted(1, 736), "Reviewed by p/m in a read-only session.");
  assert.equal(
    composed.split("\n")[0],
    "Coverage: 737 changed paths, 1 offered with its patch, 736 listed without one (736 by the size limit). 1 batch.",
  );
  const coverageAt = composed.indexOf("Coverage:");
  const reviewAt = composed.indexOf("Review:");
  assert.equal(coverageAt < reviewAt, true);
  assert.match(composed, /^Coverage:[^\n]*\nReview: 1 finding,/);
  assert.ok(composed.endsWith("Reviewed by p/m in a read-only session."));
});

test("everything fits one review: the coverage line states all paths offered and one batch", () => {
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], [], [input("a.ts", "x".repeat(50)), input("b.py", "y".repeat(40))], "Reviewed by p/m in a read-only session.");
  assert.equal(
    composed.split("\n")[0],
    "Coverage: 2 changed paths, 2 offered with their patch, 0 listed without one. 1 batch.",
  );
});

test("appended lists follow the reviewer's report and keep every item", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [{ path: "src/offered.ts", line: 5 }],
    [{ definition: { path: "src/offered.ts", name: "runJob", line: 20 }, references: [{ path: "src/other.ts", line: 3 }] }],
    [input("blob.bin", null, { status: "untracked", excluded: "binary" })],
    "Reviewed by p/m in a read-only session.",
  );
  const reportAt = composed.indexOf("removes the deadline guard");
  const commentsAt = composed.indexOf("Added comments the reviewer did not address:");
  const definitionsAt = composed.indexOf("Changed definitions the reviewer did not trace:");
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  assert.equal(reportAt < commentsAt, true);
  assert.equal(commentsAt < definitionsAt, true);
  assert.equal(definitionsAt < excludedAt, true);
  assert.ok(composed.includes("- src/offered.ts:5"));
  assert.ok(composed.includes("- runJob at src/offered.ts:20, reference not cited:"));
  assert.ok(composed.includes("- src/other.ts:3"));
  assert.ok(composed.includes("- blob.bin (untracked): binary"));
});
