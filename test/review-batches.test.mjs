import assert from "node:assert/strict";
import { test } from "node:test";

const {
  ASK_BATCH_THRESHOLD,
  batchesInput,
  batchesQuestionResult,
  batchConcurrency,
  mergeBatchResults,
  MIN_MERGE_CHARS,
  MAX_CONCURRENT_BATCHES,
  needsBatchesQuestion,
  planBatches,
  selectedBatchCount,
} = await import("../dist/review-batches.js");
const { batchCharLimit, MAX_TOTAL_PATCH_CHARS } = await import("../dist/review-prompt.js");
const { coverageLine } = await import("../dist/review-coverage.js");

function input(path, patch, extras = {}) {
  return { path, status: "unstaged", patch, content: null, excluded: null, ...extras };
}

function traced(path, name, references) {
  return { definition: { path, name, line: 1 }, references };
}

const batchPaths = (plan) => plan.batches.map((batch) => batch.inputs.map((item) => item.path));

test("at most three batches run at once by constant", () => {
  assert.equal(MAX_CONCURRENT_BATCHES, 3);
});

test("the minimum merge size constant is positive and below the prompt budget", () => {
  assert.equal(MIN_MERGE_CHARS, 20_000);
  assert.ok(MIN_MERGE_CHARS < MAX_TOTAL_PATCH_CHARS);
});

test("every patch fitting the limit forms exactly one batch", () => {
  const plan = planBatches([input("b.py", "y".repeat(40)), input("a.ts", "x".repeat(50))], [], 200);
  assert.equal(plan.batches.length, 1);
  assert.deepEqual(batchPaths(plan), [["a.ts", "b.py"]]);
  assert.equal(plan.batches[0]?.context.length, 0);
  assert.equal(plan.batches[0]?.omitted.size, 0);
});

test("excluded inputs never enter a batch", () => {
  const plan = planBatches(
    [input("a.ts", "x".repeat(50)), input("blob.bin", null, { status: "untracked", excluded: "binary" })],
    [],
    40,
  );
  assert.deepEqual(batchPaths(plan).flat(), ["a.ts"]);
});

test("linked paths stay together across a rename", () => {
  const inputs = [
    input("old.ts", "x".repeat(400), { status: "deleted" }),
    input("new.ts", "x".repeat(400), { status: "staged" }),
    input("c.ts", "x".repeat(400)),
  ];
  const definitions = [traced("old.ts", "runJob", [{ path: "new.ts", line: 1 }])];
  const plan = planBatches(inputs, definitions, 1000);
  assert.equal(plan.batches.length, 2);
  const renameBatch = plan.batches.find((batch) => batch.inputs.some((item) => item.path === "new.ts"));
  assert.deepEqual(
    renameBatch?.inputs.map((item) => item.path),
    ["new.ts", "old.ts"],
  );
});

test("a component is split by directory only when too large", () => {
  const inputs = [
    input("src/keep/a.ts", "x".repeat(300)),
    input("src/keep/b.ts", "x".repeat(300)),
    input("src/big/one.ts", "x".repeat(300)),
    input("src/big/two.ts", "x".repeat(300)),
  ];
  const definitions = [
    traced("src/keep/a.ts", "alpha", [{ path: "src/keep/b.ts", line: 2 }]),
    traced("src/keep/b.ts", "beta", [{ path: "src/big/one.ts", line: 3 }]),
    traced("src/big/one.ts", "gamma", [{ path: "src/big/two.ts", line: 4 }]),
  ];
  const split = planBatches(inputs, definitions, 1000);
  assert.deepEqual(batchPaths(split), [
    ["src/big/one.ts", "src/big/two.ts"],
    ["src/keep/a.ts", "src/keep/b.ts"],
  ]);
  assert.deepEqual(
    split.batches.map((batch) => batch.name),
    ["src/big", "src/keep"],
  );
  const whole = planBatches(inputs, definitions, 2000);
  assert.equal(whole.batches.length, 1);
});

test("tiny components merge with the one sharing the deepest common directory", () => {
  const inputs = [
    input("src/lib/deep/x.ts", "x".repeat(100)),
    input("src/lib/deep/y.ts", "x".repeat(100)),
    input("src/other/z.ts", "x".repeat(100)),
    input("w.ts", "x".repeat(600)),
  ];
  const plan = planBatches(inputs, [], 500);
  assert.equal(plan.batches.length, 2);
  assert.deepEqual(batchPaths(plan), [
    ["src/lib/deep/x.ts", "src/lib/deep/y.ts", "src/other/z.ts"],
    ["w.ts"],
  ]);
  const oversized = plan.batches[1];
  assert.deepEqual([...(oversized?.omitted ?? [])], ["w.ts"]);
});

test("a single path above the limit is its own batch with the patch omitted", () => {
  const plan = planBatches([input("huge.ts", "x".repeat(600)), input("small.ts", "x".repeat(100))], [], 500);
  const batches = plan.batches.map((batch) => batch.inputs.map((item) => item.path));
  assert.ok(batches.some((paths) => paths.length === 1 && paths[0] === "huge.ts"));
  const hugeBatch = plan.batches.find((batch) => batch.inputs[0]?.path === "huge.ts");
  assert.deepEqual([...(hugeBatch?.omitted ?? [])], ["huge.ts"]);
});

test("entry-point batches come first and are named by their directory", () => {
  const big = "x".repeat(MIN_MERGE_CHARS + 1);
  const inputs = [input("src/q/util.ts", "x".repeat(100)), input("src/p/handler.ts", big)];
  const definitions = [traced("src/p/handler.ts", "handleRequest", [{ path: "unchanged.ts", line: 5 }])];
  const plan = planBatches(inputs, definitions, MIN_MERGE_CHARS + 100);
  assert.deepEqual(batchPaths(plan), [["src/p/handler.ts"], ["src/q/util.ts"]]);
  assert.equal(plan.batches[0]?.name, "src/p");
  assert.equal(plan.batches[1]?.name, "src/q");
});

test("a batch spanning top-level directories is named by them", () => {
  const plan = planBatches([input("a.ts", "x".repeat(100)), input("b/c.ts", "x".repeat(100))], [], 500);
  assert.equal(plan.batches[0]?.name, "a.ts + b");
});

test("a batch spanning more than three top-level directories is named by three and a count", () => {
  const inputs = ["a/x.ts", "b/y.ts", "c/z.ts", "d/w.ts", "e/v.ts"].map((path) => input(path, "x".repeat(10)));
  const plan = planBatches(inputs, [], 1000);
  assert.equal(plan.batches.length, 1);
  assert.equal(plan.batches[0]?.name, "a + b + c + 2 more");
});

test("a batch name is capped at about sixty characters", () => {
  const deep = "backend/audio-generator/src/main/java/com/sutulovai/lingadingo/audiogenerator/render/Worker.java";
  const plan = planBatches([input(deep, "x".repeat(600))], [], 500);
  assert.ok((plan.batches[0]?.name.length ?? 0) <= 60, plan.batches[0]?.name);
  assert.ok(plan.batches[0]?.name.endsWith("…"), plan.batches[0]?.name);
});

test("two batches with the same directory name get a counter suffix in path order", () => {
  const plan = planBatches(
    [input("src/big/one.ts", "x".repeat(600)), input("src/big/two.ts", "x".repeat(600)), input("small.ts", "x".repeat(100))],
    [],
    500,
  );
  const byPath = new Map(plan.batches.map((batch) => [batch.inputs[0]?.path, batch.name]));
  assert.equal(byPath.get("src/big/one.ts"), "src/big");
  assert.equal(byPath.get("src/big/two.ts"), "src/big #2");
  assert.equal(byPath.get("small.ts"), "small.ts");
});

test("planning is deterministic on shuffled input", () => {
  const inputs = [
    input("src/keep/a.ts", "x".repeat(300)),
    input("src/keep/b.ts", "x".repeat(300)),
    input("src/big/one.ts", "x".repeat(300)),
    input("src/big/two.ts", "x".repeat(300)),
  ];
  const definitions = [
    traced("src/keep/a.ts", "alpha", [{ path: "src/keep/b.ts", line: 2 }]),
    traced("src/keep/b.ts", "beta", [{ path: "src/big/one.ts", line: 3 }]),
    traced("src/big/one.ts", "gamma", [{ path: "src/big/two.ts", line: 4 }]),
  ];
  const first = planBatches(inputs, definitions, 1000);
  const second = planBatches([...inputs].reverse(), [...definitions].reverse(), 1000);
  assert.deepEqual(batchPaths(second), batchPaths(first));
  assert.deepEqual(
    second.batches.map((batch) => batch.name),
    first.batches.map((batch) => batch.name),
  );
});

test("a cross-batch reference attaches the defining patch capped to the remaining budget", () => {
  const inputs = [input("mod/a/a.ts", "x".repeat(400)), input("mod/b/b.ts", "x".repeat(400))];
  const definitions = [traced("mod/a/a.ts", "runJob", [{ path: "mod/b/b.ts", line: 9 }])];
  const plan = planBatches(inputs, definitions, 500);
  assert.equal(plan.batches.length, 2);
  const consumer = plan.batches.find((batch) => batch.inputs.some((item) => item.path === "mod/b/b.ts"));
  assert.equal(consumer?.context.length, 1);
  assert.equal(consumer?.context[0]?.path, "mod/a/a.ts");
  assert.equal(consumer?.context[0]?.name, "runJob");
  assert.equal(consumer?.context[0]?.patch.length, 100);
  assert.equal(consumer?.context[0]?.truncated, true);
  const producer = plan.batches.find((batch) => batch.inputs.some((item) => item.path === "mod/a/a.ts"));
  assert.equal(producer?.context.length, 0);
});

test("a context patch with no remaining budget is carried as empty and marked truncated", () => {
  const inputs = [input("mod/a/a.ts", "x".repeat(400)), input("mod/b/b.ts", "x".repeat(500))];
  const definitions = [traced("mod/a/a.ts", "runJob", [{ path: "mod/b/b.ts", line: 9 }])];
  const plan = planBatches(inputs, definitions, 500);
  const consumer = plan.batches.find((batch) => batch.inputs.some((item) => item.path === "mod/b/b.ts"));
  assert.deepEqual(consumer?.context[0]?.patch, "");
  assert.equal(consumer?.context[0]?.truncated, true);
});

const BATCH_ONE_REPORT = [
  "The request path loses its deadline guard.",
  "",
  "1. src/a.ts:5 removes the deadline guard, so a stalled request never rejects and no error reaches the caller.",
  "2. src/b.ts:6 retries a cancelled request instead of failing it, so the caller sees a duplicate write.",
  "",
  "## Notes (not findings)",
  "",
  "1. src/a.ts:9 the stored value format is correct as written.",
  "",
  "## Not verified",
  "",
  "- Did not run the integration test, because the reviewer cannot execute code.",
].join("\n");

const BATCH_TWO_REPORT = [
  "The batch two files are correct.",
  "",
  "1. src/a.ts:5 removes the deadline guard, so a stalled request never rejects and no error reaches the caller.",
  "2. src/c.ts:7 passes the raw response to the caller, which expects a parsed body and renders the JSON text.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

function findingNumbers(merged, citations) {
  const wanted = new Set(citations);
  return [...merged.matchAll(/^(\d+)\. \[[^\]]+\] (src\/[a-z]+\.ts:\d+)/gm)]
    .filter((match) => wanted.has(match[2]))
    .map((match) => Number.parseInt(match[1], 10));
}

test("findings of every batch come before the batch notes and not-verified lists", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: BATCH_ONE_REPORT },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  const findingsAt = merged.indexOf("## Findings");
  const firstBatchAt = merged.indexOf("## Batch: src/a");
  const notesAt = merged.indexOf("Notes (not findings)");
  const notVerifiedAt = merged.indexOf("Did not run the integration test");
  assert.ok(findingsAt !== -1);
  assert.ok(firstBatchAt > findingsAt);
  assert.ok(notesAt > firstBatchAt);
  assert.ok(notVerifiedAt > notesAt);
  assert.ok(merged.indexOf("2. [src/a] src/b.ts:6") < firstBatchAt);
});

test("every finding is prefixed with its batch name under one findings section", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: BATCH_ONE_REPORT },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  assert.ok(merged.includes("1. [src/a] src/a.ts:5 removes the deadline guard"));
  assert.ok(merged.includes("2. [src/a] src/b.ts:6 retries a cancelled request"));
  assert.ok(merged.includes("3. [src/c] src/c.ts:7 passes the raw response"));
});

test("a merge with no findings states so under the findings heading", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: "All checked paths behave correctly." }]);
  const findingsAt = merged.indexOf("## Findings");
  assert.ok(findingsAt !== -1);
  assert.ok(merged.slice(findingsAt).includes("None."));
});

test("a failed batch is named with its paths and the other batches are still returned", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts", "src/b.ts"], report: null },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  assert.ok(merged.includes("## Batch: src/a (not reviewed)"));
  assert.ok(merged.includes("- src/a.ts"));
  assert.ok(merged.includes("- src/b.ts"));
  assert.deepEqual(findingNumbers(merged, ["src/a.ts:5", "src/c.ts:7"]), [1, 2]);
  assert.ok(merged.includes("src/c.ts:7"));
  assert.ok(merged.includes("Nothing else came up."));
});

test("mergeBatchResults renumbers into one sequence and keeps a duplicate finding once", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: BATCH_ONE_REPORT },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  const wanted = ["src/a.ts:5", "src/b.ts:6", "src/c.ts:7"];
  const pairs = [...merged.matchAll(/^(\d+)\. \[[^\]]+\] (src\/[a-z]+\.ts:\d+)/gm)]
    .filter((match) => wanted.includes(match[2]))
    .map((match) => [match[2], Number.parseInt(match[1], 10)]);
  assert.deepEqual(pairs, [
    ["src/a.ts:5", 1],
    ["src/b.ts:6", 2],
    ["src/c.ts:7", 3],
  ]);
  assert.equal(merged.includes("The request path loses its deadline guard."), true);
  assert.ok(merged.includes("## Batch: src/a"));
  assert.ok(merged.includes("## Batch: src/c"));
  assert.ok(merged.includes("Did not run the integration test"));
  assert.ok(merged.includes("the stored value format is correct"));
});

test("two findings in one batch that cite the same line are both kept", () => {
  const report = [
    "Review: two defects found.",
    "",
    "## Findings",
    "",
    "1. `src/a.ts:5` drops the deadline guard, so a stalled request never rejects.",
    "2. `src/a.ts:5` also logs the caller's input, so a secret reaches the log.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report }]);
  const numbers = [...merged.matchAll(/^(\d+)\. \[src\/a\] `src\/a\.ts:5`/gm)].map((match) =>
    Number.parseInt(match[1], 10),
  );
  assert.deepEqual(numbers, [1, 2]);
});

test("a batch report without a not-verified section still renders one", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: "All checked paths behave correctly." },
  ]);
  assert.ok(merged.includes("Not verified:"));
  assert.ok(merged.includes("The reviewer stated nothing for this batch."));
});

test("batchConcurrency falls back to three when missing or invalid", () => {
  assert.equal(batchConcurrency({}), MAX_CONCURRENT_BATCHES);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "not-a-number" }), 3);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "0" }), 3);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "-1" }), 3);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "4" }), 3);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "2" }), 2);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "1" }), 1);
});

test("batchCharLimit falls back to the prompt budget", () => {
  assert.equal(batchCharLimit({}), MAX_TOTAL_PATCH_CHARS);
  assert.equal(batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "not-a-number" }), MAX_TOTAL_PATCH_CHARS);
  assert.equal(batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "0" }), MAX_TOTAL_PATCH_CHARS);
  assert.equal(batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "-5" }), MAX_TOTAL_PATCH_CHARS);
  assert.equal(batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "500" }), 500);
});

test("the ask-before-long-review threshold is five batches", () => {
  assert.equal(ASK_BATCH_THRESHOLD, 5);
});

test("a plan over five batches with no batch count asks before it reviews", () => {
  assert.equal(needsBatchesQuestion(undefined, 6), true);
  assert.equal(needsBatchesQuestion(undefined, 28), true);
  assert.equal(needsBatchesQuestion(undefined, 5), false);
  assert.equal(needsBatchesQuestion("all", 28), false);
  assert.equal(needsBatchesQuestion(3, 28), false);
});

test("the batches question result opens with the coverage line and asks exactly one question", () => {
  const coverage = coverageLine(
    { total: 438, offered: 6, withoutPatch: 432, reasons: { "by the size limit": 432 } },
    7,
  );
  const batches = [
    { name: "src/p", inputs: [], context: [], omitted: new Set() },
    { name: "src/q", inputs: [], context: [], omitted: new Set() },
    { name: "src/r", inputs: [], context: [], omitted: new Set() },
  ];
  const result = batchesQuestionResult(coverage, batches, 2);
  assert.equal(result.content.split("\n")[0], coverage);
  assert.ok(result.content.includes("The review would run 3 batches:"), result.content);
  assert.ok(result.content.includes("- src/p"), result.content);
  assert.ok(result.content.includes("- src/q"), result.content);
  assert.ok(result.content.includes("- src/r"), result.content);
  assert.ok(result.content.includes("20 minutes"), result.content);
  assert.equal((result.content.match(/\?/g) ?? []).length, 1, result.content);
  assert.ok(result.content.includes("all of them"), result.content);
});

test("the batches question result ends with the unattended instruction line and asks exactly one question", () => {
  const coverage = coverageLine(
    { total: 438, offered: 6, withoutPatch: 432, reasons: { "by the size limit": 432 } },
    7,
  );
  const result = batchesQuestionResult(coverage, [{ name: "src/p", inputs: [], context: [], omitted: new Set() }], 1);
  const lines = result.content.split("\n");
  assert.equal(
    lines[lines.length - 1],
    'When no user can answer, because the session runs unattended, call this tool again with batches set to "all" and say in your reply that the choice was made for that reason.',
  );
  assert.equal((result.content.match(/\?/g) ?? []).length, 1, result.content);
});

test("the batches input accepts a positive integer or the string all", () => {
  assert.equal(batchesInput({ batches: "all" }), "all");
  assert.equal(batchesInput({ batches: 3 }), 3);
  assert.equal(batchesInput({ batches: 1 }), 1);
  assert.equal(batchesInput({}), undefined);
  assert.equal(batchesInput({ batches: 0 }), undefined);
  assert.equal(batchesInput({ batches: -2 }), undefined);
  assert.equal(batchesInput({ batches: 2.5 }), undefined);
  assert.equal(batchesInput({ batches: "5" }), undefined);
  assert.equal(batchesInput(null), undefined);
  assert.equal(batchesInput("text"), undefined);
});

test("the selected batch count clamps to the plan and ignores the input at five batches or fewer", () => {
  assert.equal(selectedBatchCount(undefined, 28), 28);
  assert.equal(selectedBatchCount("all", 28), 28);
  assert.equal(selectedBatchCount(3, 28), 3);
  assert.equal(selectedBatchCount(40, 28), 28);
  assert.equal(selectedBatchCount(2, 4), 4);
  assert.equal(selectedBatchCount("all", 4), 4);
  assert.equal(selectedBatchCount(undefined, 4), 4);
});

test("a batch outside the requested count is named not reviewed with its paths after the reviewed batches", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: BATCH_TWO_REPORT },
    { name: "src/z", paths: ["src/z.ts", "src/y.ts"], report: null, deferred: true },
  ]);
  assert.ok(merged.includes("## Batch: src/z (not reviewed)"), merged);
  assert.ok(merged.includes("- src/z.ts"), merged);
  assert.ok(merged.includes("- src/y.ts"), merged);
  assert.ok(merged.indexOf("## Batch: src/z (not reviewed)") > merged.indexOf("## Batch: src/a"), merged);
  assert.ok(!merged.includes("timed out or returned no report"), merged);
});

test("the fallback head counts only the batches the review attempted", () => {
  const report = [
    "1. src/a.ts:5 removes the deadline guard, so a stalled request never rejects.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report },
    { name: "src/b", paths: ["src/b.ts"], report },
    { name: "src/z", paths: ["src/z.ts"], report: null, deferred: true },
  ]);
  assert.match(merged, /^The review ran in 2 batches; the findings follow\./);
});
