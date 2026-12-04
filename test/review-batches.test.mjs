import assert from "node:assert/strict";
import { test } from "node:test";

const {
  ASK_BATCH_THRESHOLD,
  batchesInput,
  batchesQuestionResult,
  batchConcurrency,
  batchDispatch,
  batchFailureSummary,
  mergeBatchResults,
  MIN_MERGE_CHARS,
  MAX_CONCURRENT_BATCHES,
  needsBatchesQuestion,
  patchesSentCount,
  planBatches,
  sanitizeDetail,
  selectedBatchCount,
  usableBatchReport,
} = await import("../dist/review-batches.js");
const { batchCharLimit, MAX_TOTAL_PATCH_CHARS, reviewPrompt } = await import("../dist/review-prompt.js");
const { composeDiffResult, coverageCounts, coverageLine } = await import("../dist/review-coverage.js");
const { preflightBudget } = await import("../dist/review-selection.js");

function input(path, patch, extras = {}) {
  return { path, status: "unstaged", patch, content: null, excluded: null, ...extras };
}

function traced(path, name, references) {
  return { definition: { path, name, line: 1 }, references };
}

function scanCountingTraced(entries) {
  let pulls = 0;
  const proxy = new Proxy(entries, {
    get(target, property) {
      if (property === Symbol.iterator) {
        return () => {
          const iterator = target[Symbol.iterator]();
          return {
            [Symbol.iterator]() {
              return this;
            },
            next() {
              pulls += 1;
              return iterator.next();
            },
          };
        };
      }
      const value = target[property];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { traced: proxy, pulls: () => pulls };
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

test("batch planning scans the reference set a bounded number of times regardless of batch count", () => {
  const build = (packageCount) => {
    const inputs = [];
    for (let index = 0; index < packageCount; index += 1) {
      inputs.push(input(`pkg${index}/big/one.ts`, "x".repeat(450)));
      inputs.push(input(`pkg${index}/big/two.ts`, "x".repeat(450)));
    }
    const tracedEntries = [
      traced("pkg0/big/one.ts", "alpha", [{ path: "pkg1/big/one.ts", line: 2 }]),
      traced("pkg1/big/two.ts", "beta", [{ path: "unchanged.ts", line: 3 }]),
      traced("pkg2/big/one.ts", "gamma", []),
      traced("pkg3/big/two.ts", "delta", [{ path: "pkg4/big/one.ts", line: 5 }]),
      traced("pkg5/big/one.ts", "epsilon", [{ path: "also-unchanged.ts", line: 6 }]),
    ];
    return { inputs, traced: tracedEntries };
  };
  const small = build(2);
  const smallScan = scanCountingTraced(small.traced);
  const smallBudget = preflightBudget();
  planBatches(small.inputs, smallScan.traced, 1000, smallBudget);
  const large = build(8);
  const largeScan = scanCountingTraced(large.traced);
  const largeBudget = preflightBudget();
  planBatches(large.inputs, largeScan.traced, 1000, largeBudget);

  assert.equal(largeBudget.groupScans, smallBudget.groupScans, String(largeBudget.groupScans));
  assert.equal(largeBudget.groupScans, 1, String(largeBudget.groupScans));
  assert.equal(largeScan.pulls(), smallScan.pulls(), `${largeScan.pulls()} vs ${smallScan.pulls()}`);
  assert.ok(smallBudget.groupScans > 0);
});

test("mergeBatchResults carries the preflight omission line after the head", () => {
  const merged = mergeBatchResults(
    [{ name: "src/a", paths: ["src/a.ts"], report: BATCH_ONE_REPORT }],
    ["Preflight budget reached: reference search covered 300 of 412 changed definitions."],
  );
  assert.ok(merged.startsWith("The review found 2 findings across 1 batch."), merged);
  const omissionAt = merged.indexOf("Preflight budget reached: reference search covered 300 of 412 changed definitions.");
  const findingsAt = merged.indexOf("## Findings");
  assert.ok(omissionAt > 0 && omissionAt < findingsAt, merged);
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

test("a changed caller beyond the display cap still joins the batch of the definition", () => {
  const inputs = [
    input("mod/a.ts", "x".repeat(21_000)),
    input("mod/b.ts", "x".repeat(21_000)),
    input("mod/d.ts", "x".repeat(21_000)),
  ];
  const displayReferences = Array.from({ length: 20 }, (_, index) => ({
    path: `caller-${index}.py`,
    line: index + 1,
  }));
  const linked = [
    {
      definition: { path: "mod/a.ts", name: "runJob", line: 1 },
      references: displayReferences,
      allReferences: [...displayReferences, { path: "mod/b.ts", line: 9 }],
    },
  ];
  const linkedPlan = planBatches(inputs, linked, 50_000);
  assert.equal(linkedPlan.batches.length, 2);
  assert.deepEqual(
    linkedPlan.batches.map((batch) => batch.inputs.map((item) => item.path)).sort(),
    [["mod/a.ts", "mod/b.ts"], ["mod/d.ts"]],
  );
  const unlinked = [{ definition: { path: "mod/a.ts", name: "runJob", line: 1 }, references: displayReferences }];
  assert.equal(planBatches(inputs, unlinked, 50_000).batches.length, 3);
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
  assert.ok(merged.startsWith("The review found 3 findings across 2 batches."), merged);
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

const QUEUE_DEADLINE_REPORT = [
  "The queue loses its deadline guard.",
  "",
  "1. src/queue.ts:30 removes the deadline check, so a stuck job blocks the queue forever and no completion ever fires.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

const QUEUE_DUPLICATE_REPORT = [
  "The queue can download one document twice.",
  "",
  "1. src/queue.ts:30 re-enters the download path without a seen marker, so one job downloads the same document twice.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

test("different defects at one location from two batches are both preserved", () => {
  const merged = mergeBatchResults([
    { name: "src/queue", paths: ["src/queue.ts"], report: QUEUE_DEADLINE_REPORT },
    { name: "src/queue #2", paths: ["src/queue.ts"], report: QUEUE_DUPLICATE_REPORT },
  ]);
  const numbers = [...merged.matchAll(/^(\d+)\. \[[^\]]+\] src\/queue\.ts:30/gm)].map((match) =>
    Number.parseInt(match[1], 10),
  );
  assert.deepEqual(numbers, [1, 2]);
  assert.ok(merged.includes("removes the deadline check"), merged);
  assert.ok(merged.includes("downloads the same document twice"), merged);
});

test("the merged verdict reflects the findings of every batch", () => {
  const noDefects = [
    "No defects found in these files.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: noDefects },
    { name: "src/queue", paths: ["src/queue.ts"], report: QUEUE_DUPLICATE_REPORT },
  ]);
  assert.ok(!merged.includes("No defects found in these files."), merged);
  assert.ok(merged.startsWith("The review found 1 finding across 2 batches."), merged);
});

test("a batch report without a not-verified section still renders one", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: "All checked paths behave correctly." },
  ]);
  assert.ok(merged.includes("Not verified:"));
  assert.ok(merged.includes("The reviewer stated nothing for this batch."));
});

test("batchConcurrency uses the default when missing and refuses invalid values", () => {
  assert.equal(batchConcurrency({}), MAX_CONCURRENT_BATCHES);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: " 1 " }), 1);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "2" }), 2);
  assert.equal(batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "4" }), 3);
  assert.throws(
    () => batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "17oops" }),
    /LOCAL_REVIEWER_BATCH_CONCURRENCY/,
  );
  assert.throws(() => batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "0" }), /LOCAL_REVIEWER_BATCH_CONCURRENCY/);
  assert.throws(
    () => batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "-2" }),
    /LOCAL_REVIEWER_BATCH_CONCURRENCY/,
  );
  assert.throws(
    () => batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "not-a-number" }),
    /LOCAL_REVIEWER_BATCH_CONCURRENCY/,
  );
  assert.throws(() => batchConcurrency({ LOCAL_REVIEWER_BATCH_CONCURRENCY: "2.5" }), /LOCAL_REVIEWER_BATCH_CONCURRENCY/);
});

test("batchCharLimit uses the default when missing and refuses invalid values", () => {
  assert.equal(batchCharLimit({}), MAX_TOTAL_PATCH_CHARS);
  assert.equal(batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: " 500 " }), 500);
  assert.throws(
    () => batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "17oops" }),
    /LOCAL_REVIEWER_BATCH_LIMIT/,
  );
  assert.throws(() => batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "0" }), /LOCAL_REVIEWER_BATCH_LIMIT/);
  assert.throws(() => batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "-5" }), /LOCAL_REVIEWER_BATCH_LIMIT/);
  assert.throws(
    () => batchCharLimit({ LOCAL_REVIEWER_BATCH_LIMIT: "not-a-number" }),
    /LOCAL_REVIEWER_BATCH_LIMIT/,
  );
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
  assert.ok(result.content.includes("about 40 minutes (20 minutes per batch, 3 batches, 2 running at once)"), result.content);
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
  assert.equal(batchesInput(null), undefined);
  assert.equal(batchesInput("text"), undefined);
});

test("the batches input refuses invalid values instead of silently ignoring them", () => {
  assert.throws(() => batchesInput({ batches: "17oops" }), /batches/);
  assert.throws(() => batchesInput({ batches: "5" }), /batches/);
  assert.throws(() => batchesInput({ batches: 0 }), /batches/);
  assert.throws(() => batchesInput({ batches: -2 }), /batches/);
  assert.throws(() => batchesInput({ batches: 2.5 }), /batches/);
  assert.throws(() => batchesInput({ batches: null }), /batches/);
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

test("the head counts only the batches the review attempted", () => {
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
  assert.match(merged, /^The review found 1 finding across 2 batches\./);
});

test("a failed batch is not counted as a clean review in the merged head", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: null }]);
  assert.ok(merged.startsWith("Review failed: every batch failed (1 returned no report)."), merged);
  assert.ok(!merged.includes("no defects"), merged);
});

test("an empty batch report is recorded as not reviewed, not completed", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: "   " }]);
  assert.ok(merged.includes("## Batch: src/a (not reviewed)"), merged);
  assert.ok(merged.includes("returned no report"), merged);
  assert.ok(!merged.includes("no defects"), merged);
});

test("findings from completed batches are reported alongside the failed count", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: null },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  assert.ok(merged.startsWith("The review found 2 findings across 2 batches; 1 returned no report."), merged);
});

test("batchDispatch counts attempted, completed, failed, deferred, and patches sent from actual outcomes", () => {
  const batches = [
    { name: "a", inputs: [input("a.ts", "x".repeat(10)), input("blob.bin", null, { status: "untracked", excluded: "binary" })], context: [], omitted: new Set() },
    { name: "b", inputs: [input("b.ts", "y".repeat(10))], context: [], omitted: new Set(["b.ts"]) },
    { name: "c", inputs: [input("c.ts", "z".repeat(10))], context: [], omitted: new Set() },
  ];
  const dispatch = batchDispatch(5, batches, [{ report: "report" }, { report: null, failure: "setup-error", failureDetail: "create failed" }, { report: "", failure: "empty" }], [
    { name: "d", inputs: [], context: [], omitted: new Set() },
    { name: "e", inputs: [], context: [], omitted: new Set() },
  ]);
  assert.deepEqual(dispatch, { planned: 5, attempted: 3, completed: 1, failed: 2, deferred: 2, patchesSent: 2 });
});

test("a cancelled batch counts as failed and is never completed", () => {
  const batches = [{ name: "a", inputs: [input("a.ts", "x")], context: [], omitted: new Set() }];
  const dispatch = batchDispatch(1, batches, [{ report: null, failure: "cancelled" }], []);
  assert.deepEqual(dispatch, { planned: 1, attempted: 1, completed: 0, failed: 1, deferred: 0, patchesSent: 1 });
});

test("patchesSentCount excludes patchless and size-omitted inputs of attempted batches", () => {
  const batches = [
    { name: "a", inputs: [input("a.ts", "x"), input("b.ts", null)], context: [], omitted: new Set(["a.ts"]) },
    { name: "b", inputs: [input("c.ts", "y")], context: [], omitted: new Set() },
  ];
  assert.equal(patchesSentCount(batches), 1);
});

test("the question precedes the batch-name list so truncation cannot hide it", () => {
  const coverage = coverageLine(
    { total: 438, offered: 6, withoutPatch: 432, reasons: { "by the size limit": 432 } },
    7,
    { planned: 7, attempted: 0, completed: 0, failed: 0, deferred: 7, patchesSent: 0 },
  );
  const batches = Array.from({ length: 28 }, (_, index) => ({
    name: `src/b${index}`,
    inputs: [],
    context: [],
    omitted: new Set(),
  }));
  const result = batchesQuestionResult(coverage, batches, 3);
  const questionAt = result.content.indexOf("How many batches should the review run");
  const listAt = result.content.indexOf("The review would run 28 batches:");
  assert.equal(result.content.split("\n")[0], coverage);
  assert.ok(result.content.includes("No patches sent."), result.content);
  assert.ok(questionAt !== -1 && questionAt < listAt, result.content);
});

test("six planned with one selected that fails states the failed batch and the five deferred ones", () => {
  const selected = { name: "src/a", inputs: [input("src/a.ts", "x".repeat(20))], context: [], omitted: new Set() };
  const deferredNames = ["src/b", "src/c", "src/d", "src/e", "src/f"];
  const deferred = deferredNames.map((name) => ({
    name,
    inputs: [input(`${name}/one.ts`, "x".repeat(20))],
    context: [],
    omitted: new Set(),
  }));
  const dispatch = batchDispatch(6, [selected], [{ report: null }], deferred);
  const merged = mergeBatchResults([
    { name: selected.name, paths: ["src/a.ts"], report: null },
    ...deferred.map((batch) => ({
      name: batch.name,
      paths: batch.inputs.map((batchInput) => batchInput.path),
      report: null,
      deferred: true,
    })),
  ]);
  const composed = composeDiffResult(
    merged,
    [],
    [],
    [input("src/a.ts", "x".repeat(20))],
    "Reviewed by p/m in a read-only session.",
    6,
    new Set(),
    undefined,
    true,
    dispatch,
  );
  assert.match(
    composed,
    /^Coverage: 1 changed path, 1 offered with its patch, 0 listed without one\. 6 batches planned, 1 attempted, 0 completed, 1 failed, 5 deferred\./,
  );
  assert.ok(composed.includes("## Batch: src/a (not reviewed)"), composed);
  for (const name of deferredNames) {
    assert.ok(composed.includes(`## Batch: ${name} (not reviewed)`), name);
  }
  assert.ok(composed.includes("the requested batch count stopped before this batch"), composed);
  assert.ok(composed.includes("1 returned no report"), composed);
  assert.ok(!composed.includes("found no defects"), composed);
});

test("a session setup error is named as its kind in the batch section and the head", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: null, failure: "setup-error", failureDetail: "model setup rejected: gpustack/glm-5.3-flash is not available" },
    { name: "src/c", paths: ["src/c.ts"], report: BATCH_TWO_REPORT },
  ]);
  assert.ok(merged.includes("## Batch: src/a (not reviewed)"), merged);
  assert.ok(
    merged.includes(
      "Not reviewed: the batch failed: session setup error: model setup rejected: gpustack/glm-5.3-flash is not available.",
    ),
    merged,
  );
  assert.ok(merged.startsWith("The review found 2 findings across 2 batches; 1 failed: session setup error."), merged);
  assert.ok(!merged.includes("timed out or returned no report"), merged);
});

test("a timeout outcome is named as a timeout, not folded into a generic empty result", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: null, failure: "timeout" }]);
  assert.ok(merged.includes("Not reviewed: the review of this batch timed out."), merged);
  assert.ok(merged.startsWith("Review failed: every batch failed (1 timed out)."), merged);
});

test("an empty outcome names the empty result kind", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: null, failure: "empty" }]);
  assert.ok(merged.includes("Not reviewed: the child session returned an empty report."), merged);
  assert.ok(merged.startsWith("Review failed: every batch failed (1 returned no report)."), merged);
});

test("a cancelled batch is its own kind and never reads as a timeout", () => {
  const merged = mergeBatchResults([{ name: "src/a", paths: ["src/a.ts"], report: null, failure: "cancelled" }]);
  assert.ok(merged.includes("Not reviewed: the review of this batch was cancelled."), merged);
  assert.ok(merged.startsWith("Review failed: every batch failed (1 was cancelled)."), merged);
  assert.ok(!merged.includes("timed out"), merged);
});

test("a cancelled batch's failure detail names the abort in the merged section", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: null, failure: "cancelled", failureDetail: "the caller aborted the review" },
  ]);
  assert.ok(
    merged.includes("Not reviewed: the review of this batch was cancelled: the caller aborted the review."),
    merged,
  );
  assert.ok(!merged.includes("timed out"), merged);
});

test("with no successful batches the head names the failure kinds and never claims a clean review", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: null, failure: "setup-error", failureDetail: "model setup rejected: no such model" },
    { name: "src/b", paths: ["src/b.ts"], report: null, failure: "timeout" },
  ]);
  assert.ok(
    merged.startsWith(
      "Review failed: every batch failed (1 failed: session setup error, 1 timed out).",
    ),
    merged,
  );
  assert.ok(!merged.includes("no defects"), merged);
});

test("batchFailureSummary names each failure kind with its count and skips completed batches", () => {
  assert.equal(
    batchFailureSummary([
      { report: null, failure: "setup-error", failureDetail: "x" },
      { report: null, failure: "timeout" },
      { report: null, failure: "cancelled" },
      { report: "text" },
    ]),
    "1 failed: session setup error, 1 timed out, 1 was cancelled",
  );
  assert.equal(batchFailureSummary([{ report: "text" }]), "");
});

test("a credential-shaped failure detail is redacted before it reaches the merged result", () => {
  const merged = mergeBatchResults([
    {
      name: "src/a",
      paths: ["src/a.ts"],
      report: null,
      failure: "setup-error",
      failureDetail: "create failed for ghp_16C7e42F292c6912E7710c838347Ae178B4a with token=sk-live-abcdef0123456789abcdef",
    },
  ]);
  assert.ok(merged.includes("## Batch: src/a (not reviewed)"), merged);
  assert.ok(!merged.includes("ghp_16C7e42F292c6912E7710c838347Ae178B4a"), merged);
  assert.ok(!merged.includes("sk-live-abcdef0123456789abcdef"), merged);
  assert.ok(merged.includes("token=<redacted>"), merged);
});

test("a non-sensitive failure detail survives sanitization unchanged", () => {
  assert.equal(
    sanitizeDetail("model setup rejected: gpustack/glm-5.3-flash is not available"),
    "model setup rejected: gpustack/glm-5.3-flash is not available",
  );
});

test("usableBatchReport requires findings or a verdict backed by a Not verified section", () => {
  assert.equal(usableBatchReport("Unable to read the workspace files."), false);
  assert.equal(usableBatchReport("I could not access the repository."), false);
  assert.equal(usableBatchReport("No defects found.\n\n## Not verified\n\n- Nothing was executed."), true);
  assert.equal(usableBatchReport("1. src/a.ts:9 the guard runs after the write"), true);
  assert.equal(usableBatchReport(""), false);
});

test("a refusal carrying a Not verified section is still not a usable report", () => {
  assert.equal(usableBatchReport("Unable to read the workspace files.\n\n## Not verified\n- Every file."), false);
  assert.equal(usableBatchReport("Could not list the changes.\n\n## Not verified\n- nothing."), false);
  assert.equal(usableBatchReport("All checked paths passed.\n\n## Not verified\n- Nothing was executed."), false);
});

test("only the exact mandated affirmative line makes a finding-free report usable", () => {
  assert.equal(usableBatchReport("No defects found.\n\n## Not verified\n- Nothing was executed."), true);
  assert.equal(usableBatchReport("Preamble.\nNo defects found.\n\n## Not verified\n- Nothing was executed."), true);
  assert.equal(usableBatchReport("no defects found\n\n## Not verified\n- Nothing was executed."), false);
  assert.equal(usableBatchReport("No defects found."), false);
});

test("mergeBatchResults renders an unusable batch as not reviewed with its reply preserved", () => {
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: null, failure: "unusable", failureDetail: "Unable to read the workspace files." },
  ]);
  assert.ok(!merged.includes("no defects"), merged);
  assert.ok(merged.includes("not a usable report"), merged);
  assert.ok(merged.includes("Unable to read the workspace files."), merged);
});

test("mergeBatchResults keeps findings from the usable batch next to an unusable one", () => {
  const merged = mergeBatchResults([
    {
      name: "src/a",
      paths: ["src/a.ts"],
      report: null,
      failure: "unusable",
      failureDetail: "Unable to read the workspace files.",
    },
    {
      name: "src/b",
      paths: ["src/b.ts"],
      report: "1. src/b.ts:9 the cache key ignores the locale, so a later request receives stale content.\n\n## Not verified\n\n- Nothing was executed.",
    },
  ]);
  assert.ok(merged.includes("The review found 1 finding across 2 batches"), merged);
  assert.ok(merged.includes("returned no usable report"), merged);
  assert.ok(merged.includes("src/b.ts:9"), merged);
  assert.ok(merged.includes("Unable to read the workspace files."), merged);
});

test("mergeBatchResults still reports no defects when every batch carried a usable clean report", () => {
  const clean = "No defects found.\n\n## Not verified\n\n- Nothing was executed.";
  const merged = mergeBatchResults([
    { name: "src/a", paths: ["src/a.ts"], report: clean },
    { name: "src/b", paths: ["src/b.ts"], report: clean },
  ]);
  assert.ok(merged.includes("The review found no defects across 2 batches."), merged);
});

test("one omission set drives plan, prompt, and coverage for a single oversized batch", () => {
  const limit = 50_000;
  const big = { path: "big.ts", status: "unstaged", patch: "+".repeat(60_000), content: null, excluded: null };
  const plan = planBatches([big], [], limit);
  assert.equal(plan.batches.length, 1);
  const omitted = plan.batches[0].omitted;
  assert.deepEqual([...omitted], ["big.ts"]);
  const prompt = reviewPrompt([big], [], [], undefined, true, omitted);
  assert.ok(prompt.includes("patch omitted (total diff size limit)"), prompt);
  assert.ok(!prompt.includes("+".repeat(60_000)), prompt);
  const counts = coverageCounts([big], limit, omitted);
  assert.equal(counts.offered, 0);
  assert.equal(counts.reasons["by the size limit"], 1);
});

test("an all-unusable merge discloses preserved replies with dispatch counts and never a clean bill", () => {
  const refusalA = "Unable to read the workspace files.";
  const refusalB = "I could not access the repository.";
  const outcomes = [
    { name: "alpha.py", paths: ["alpha.py"], report: null, failure: "unusable", failureDetail: refusalA },
    { name: "beta.py", paths: ["beta.py"], report: null, failure: "unusable", failureDetail: refusalB },
  ];
  const merged = mergeBatchResults(outcomes);
  const dispatch = batchDispatch(2, [{ name: "alpha.py", inputs: [], context: [], omitted: new Set() }, { name: "beta.py", inputs: [], context: [], omitted: new Set() }], outcomes, []);
  const result = composeDiffResult(merged, [], [], [], "caller", 2, new Set(), undefined, true, dispatch);
  assert.ok(!/found no defects/.test(result), result);
  assert.ok(!/found no findings/.test(result), result);
  assert.ok(result.includes("Unable to read the workspace files."), result);
  assert.ok(result.includes("I could not access the repository."), result);
  assert.match(result, /2 batches planned, 2 attempted, 0 completed, 2 failed, 0 deferred/);
  assert.match(result, /not a usable report/);
});
