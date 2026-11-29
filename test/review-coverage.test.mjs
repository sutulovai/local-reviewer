import assert from "node:assert/strict";
import { test } from "node:test";

const { allExcludedResult, coverageCounts, coverageLine, composeDiffResult, unusedCodeClaims, limitsAgainstSpec } = await import("../dist/review-coverage.js");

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

test("coverage passes a not-read budget reason through verbatim", () => {
  const inputs = [input("late.ts", null, { excluded: "not read: preflight file budget reached" })];
  assert.deepEqual(coverageCounts(inputs), {
    total: 1,
    offered: 0,
    withoutPatch: 1,
    reasons: { "not read: preflight file budget reached": 1 },
  });
});

test("coverage counts an untracked input as listed by path only, not offered with a patch", () => {
  const inputs = [input("notes.md", null, { status: "untracked", content: "# Notes" })];
  assert.deepEqual(coverageCounts(inputs), {
    total: 1,
    offered: 0,
    withoutPatch: 1,
    reasons: { "untracked, listed by path only": 1 },
  });
});

test("coverage counts an untracked input with no content under no content", () => {
  const inputs = [input("notes.md", null, { status: "untracked" })];
  assert.deepEqual(coverageCounts(inputs), { total: 1, offered: 0, withoutPatch: 1, reasons: { "no content": 1 } });
});

test("coverage counts a read untracked input whose text was not retained as listed by path only", () => {
  const inputs = [input("notes.md", null, { status: "untracked", content: null, contentRead: true })];
  assert.deepEqual(coverageCounts(inputs), {
    total: 1,
    offered: 0,
    withoutPatch: 1,
    reasons: { "untracked, listed by path only": 1 },
  });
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
  assert.ok(!composed.includes("not shown."));
});

test("with no comment rule the result states that comments were not judged and appends no comment list", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [{ path: "src/offered.ts", line: 5 }],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    undefined,
    false,
  );
  assert.equal(composed.includes("Added comments the reviewer did not address:"), false);
  assert.ok(composed.includes("Comments were not judged: the repository sets no rule for comments."));
});

function commentList(composed) {
  return composed.slice(composed.indexOf("Added comments the reviewer did not address:"));
}

function untracedList(composed) {
  const start = composed.indexOf("Changed definitions the reviewer did not trace:");
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  return composed.slice(start, excludedAt === -1 ? undefined : excludedAt);
}

function excludedList(composed) {
  return composed.slice(composed.indexOf("Excluded inputs (not reviewed):"));
}

test("appended lists cap at twenty entries and state how many more were not shown", () => {
  const comments = Array.from({ length: 25 }, (_, index) => ({ path: `src/c${index}.ts`, line: 5 }));
  const composed = composeDiffResult(ONE_FINDING_REPORT, comments, [], [], "Reviewed by p/m in a read-only session.");
  const shown = commentList(composed).split("\n").filter((line) => /^- src\/c\d+\.ts:5$/.test(line));
  assert.equal(shown.length, 20);
  assert.ok(commentList(composed).includes("- … and 5 more not shown."));
});

test("untraced references cap at twenty entries across definition groups", () => {
  const references = (prefix, count) =>
    Array.from({ length: count }, (_, index) => ({ path: `${prefix}${index}.ts`, line: 9 }));
  const traced = [
    { definition: { path: "src/d.ts", name: "runJob", line: 20 }, references: references("src/r", 15) },
    { definition: { path: "src/e.ts", name: "loadModel", line: 30 }, references: references("src/s", 10) },
  ];
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], traced, [], "Reviewed by p/m in a read-only session.");
  const list = untracedList(composed);
  assert.equal(list.split("\n").filter((line) => line.startsWith("  - src/r")).length, 15);
  assert.equal(list.split("\n").filter((line) => line.startsWith("  - src/s")).length, 5);
  assert.ok(list.includes("  … and 5 more not shown."));
});

test("a definition group past the cap shows no header line", () => {
  const references = (prefix, count) =>
    Array.from({ length: count }, (_, index) => ({ path: `${prefix}${index}.ts`, line: 9 }));
  const traced = [
    { definition: { path: "src/d.ts", name: "runJob", line: 20 }, references: references("src/r", 25) },
    { definition: { path: "src/e.ts", name: "loadModel", line: 30 }, references: references("src/s", 3) },
  ];
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], traced, [], "Reviewed by p/m in a read-only session.");
  const list = untracedList(composed);
  assert.ok(list.includes("- loadModel at src/e.ts:30") === false);
  assert.ok(list.includes("… and 8 more not shown."));
});

test("excluded inputs cap at twenty entries", () => {
  const excluded = Array.from({ length: 22 }, (_, index) =>
    input(`blob${index}.bin`, null, { status: "untracked", excluded: "binary" }),
  );
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], [], excluded, "Reviewed by p/m in a read-only session.");
  const shown = excludedList(composed).split("\n").filter((line) => /^- blob\d+\.bin \(untracked\): binary$/.test(line));
  assert.equal(shown.length, 20);
  assert.ok(excludedList(composed).includes("- … and 2 more not shown."));
});

const LIMIT_COMMENT = {
  path: "src/export.ts",
  line: 7,
  text: "known limitation: at most 100 entries; revisit when the UI supports pagination",
};

function limitList(composed) {
  return composed.slice(composed.indexOf("Documented limits not reported as defects:"));
}

const CONDITION_MET_REPORT = [
  "Review: one defect found.",
  "",
  "## Findings",
  "",
  "1. src/export.ts:7 states a limit of 100 entries, but the load script at src/load.ts:40 pushes 500 entries, so the revisit condition is met and exports silently truncate.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

const CONDITION_NOT_MET_REPORT = [
  "Review: no defects found.",
  "",
  "## Notes (not findings)",
  "",
  "- src/export.ts:7 is a documented limit whose revisit condition is not met: no caller pushes more than 100 entries.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

test("a candidate limit cited in a finding is not listed as an accepted limit", () => {
  const composed = composeDiffResult(CONDITION_MET_REPORT, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes("Documented limits not reported as defects"), false);
});

test("a candidate limit the reviewer accepted is listed with its path and line", () => {
  const composed = composeDiffResult(CONDITION_NOT_MET_REPORT, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  const limitsAt = composed.indexOf("Documented limits not reported as defects:");
  const notesAt = composed.indexOf("## Notes (not findings)");
  assert.ok(limitsAt > notesAt);
  assert.ok(limitList(composed).includes("- src/export.ts:7"));
});

test("a non-candidate comment is never listed as a documented limit", () => {
  const plain = { path: "src/export.ts", line: 3, text: "validate the input first" };
  const composed = composeDiffResult(CONDITION_NOT_MET_REPORT, [plain], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes("Documented limits not reported as defects"), false);
});

test("a candidate limit cited outside a numbered finding is still listed", () => {
  const proseOnly = [
    "Review: src/export.ts:7 documents a limit whose revisit condition no caller meets.",
    "",
    "## Notes (not findings)",
    "",
    "- src/export.ts:7 is a documented limit whose revisit condition is not met.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const composed = composeDiffResult(proseOnly, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.ok(limitList(composed).includes("- src/export.ts:7"));
});

test("documented limits cap at twenty entries", () => {
  const limits = Array.from({ length: 24 }, (_, index) => ({
    path: `src/limit${index}.ts`,
    line: 5,
    text: "known limitation: at most 100 entries; revisit when the UI supports pagination",
  }));
  const composed = composeDiffResult(ONE_FINDING_REPORT, limits, [], [], "Reviewed by p/m in a read-only session.");
  const shown = limitList(composed).split("\n").filter((line) => /^- src\/limit\d+\.ts:5$/.test(line));
  assert.equal(shown.length, 20);
  assert.ok(limitList(composed).includes("- … and 4 more not shown."));
});

const LIMIT_VS_SPEC_LINE =
  "- At least one documented limit was reported as a finding because it contradicts a requirement in the repository's specification.";

const SPEC_CONTRADICTION_REPORT = [
  "Review: one finding.",
  "",
  "## Findings",
  "",
  "1. src/export.ts:7 states a limit of 100 entries, but the spec at openspec/specs/export/spec.md:12 requires every export to keep all entries; the limit and the spec disagree, and the change must update the limit or the spec.",
  "",
  "## Not verified",
  "",
  "- Nothing else came up.",
].join("\n");

test("a limit reported against a spec is not listed as accepted and adds one line under the documented-limits list", () => {
  const composed = composeDiffResult(SPEC_CONTRADICTION_REPORT, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  const list = limitList(composed);
  assert.ok(list.includes(LIMIT_VS_SPEC_LINE));
  assert.equal(list.split("\n").filter((line) => line === "- src/export.ts:7").length, 0);
  assert.equal(composed.split(LIMIT_VS_SPEC_LINE).length - 1, 1);
});

test("a limit reported against a specification under that word also adds the line", () => {
  const report = findingReport(
    2,
    "src/export.ts:7 caps entries at 100, but the specification requires keeping every entry; the change must update the limit or the specification.",
  );
  const composed = composeDiffResult(report, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.ok(composed.includes(LIMIT_VS_SPEC_LINE));
});

test("a finding citing a limit without a spec mention adds no spec line", () => {
  const composed = composeDiffResult(CONDITION_MET_REPORT, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes(LIMIT_VS_SPEC_LINE), false);
});

test("a spec mention without a candidate citation adds no spec line", () => {
  const report = findingReport(1, "The spec at openspec/specs/export/spec.md:12 forbids truncation, and src/jobs.ts:20 drops entries.");
  const composed = composeDiffResult(report, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes(LIMIT_VS_SPEC_LINE), false);
});

test("an unnumbered remark citing a limit and the spec adds no spec line", () => {
  const report = [
    "Review: no findings.",
    "",
    "## Notes (not findings)",
    "",
    "- src/export.ts:7 contradicts the spec at openspec/specs/export/spec.md:12.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const composed = composeDiffResult(report, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes(LIMIT_VS_SPEC_LINE), false);
});

test("limitsAgainstSpec counts only numbered findings that cite a candidate and name the spec", () => {
  const plain = { path: "src/plain.ts", line: 2, text: "validate the input first" };
  assert.deepEqual(limitsAgainstSpec(SPEC_CONTRADICTION_REPORT, [LIMIT_COMMENT]), [LIMIT_COMMENT]);
  assert.deepEqual(limitsAgainstSpec(CONDITION_MET_REPORT, [LIMIT_COMMENT]), []);
  assert.deepEqual(
    limitsAgainstSpec(findingReport(1, "The spec at openspec/specs/export/spec.md:12 forbids truncation, and src/jobs.ts:20 drops entries."), [LIMIT_COMMENT]),
    [],
  );
  assert.deepEqual(
    limitsAgainstSpec(findingReport(1, "src/plain.ts:2 contradicts the spec at openspec/specs/a/spec.md:1."), [plain, LIMIT_COMMENT]),
    [],
  );
});

test("limitsAgainstSpec counts a finding that cites a candidate by a range and names the spec", () => {
  const ranged = findingReport(
    1,
    "src/export.ts:5-9 caps entries at 100, but the specification requires keeping every entry; the change must update the limit or the specification.",
  );
  assert.deepEqual(limitsAgainstSpec(ranged, [LIMIT_COMMENT]), [LIMIT_COMMENT]);
  assert.deepEqual(
    limitsAgainstSpec(
      findingReport(1, "src/export.ts:8-9 caps entries at 100, but the specification requires keeping every entry."),
      [LIMIT_COMMENT],
    ),
    [],
  );
});

test("a candidate limit cited by a range in a finding is not listed as an accepted limit and an uncited one still is", () => {
  const ranged = [
    "Review: one defect found.",
    "",
    "## Findings",
    "",
    "1. The comment block at src/export.ts:5-9 states a limit of 100 entries, but the load script at src/load.ts:40 pushes 500 entries, so the revisit condition is met and exports silently truncate.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const uncited = { path: "src/other.ts", line: 7, text: "known limitation: at most 100 entries; revisit when the UI supports pagination" };
  const composed = composeDiffResult(ranged, [LIMIT_COMMENT, uncited], [], [], "Reviewed by p/m in a read-only session.");
  assert.equal(composed.includes("- src/export.ts:7"), false);
  assert.ok(limitList(composed).includes("- src/other.ts:7"));
});

test("a limit reported against a spec through a range citation adds the one spec line and is not listed as accepted", () => {
  const ranged = [
    "Review: one finding.",
    "",
    "## Findings",
    "",
    "1. src/export.ts:5-9 states a limit of 100 entries, but the spec at openspec/specs/export/spec.md:12 requires every export to keep all entries; the limit and the spec disagree, and the change must update the limit or the spec.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const composed = composeDiffResult(ranged, [LIMIT_COMMENT], [], [], "Reviewed by p/m in a read-only session.");
  const list = limitList(composed);
  assert.ok(list.includes(LIMIT_VS_SPEC_LINE));
  assert.equal(list.split("\n").filter((line) => line === "- src/export.ts:7").length, 0);
  assert.equal(composed.split(LIMIT_VS_SPEC_LINE).length - 1, 1);
});

test("with no comment rule a caller beyond the limit stays a numbered finding and no limits list is appended", () => {
  const composed = composeDiffResult(
    CONDITION_MET_REPORT,
    [LIMIT_COMMENT],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    undefined,
    false,
  );
  assert.ok(
    composed.includes(
      "1. src/export.ts:7 states a limit of 100 entries, but the load script at src/load.ts:40 pushes 500 entries, so the revisit condition is met and exports silently truncate.",
    ),
  );
  assert.equal(composed.includes("Documented limits not reported as defects"), false);
  assert.ok(composed.includes("Comments were not judged: the repository sets no rule for comments."));
});

test("with no comment rule a limit contradicting a spec adds no limit-against-spec line", () => {
  const composed = composeDiffResult(
    SPEC_CONTRADICTION_REPORT,
    [LIMIT_COMMENT],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    undefined,
    false,
  );
  assert.equal(composed.includes(LIMIT_VS_SPEC_LINE), false);
  assert.equal(composed.includes("Documented limits not reported as defects"), false);
  assert.ok(composed.includes("Comments were not judged: the repository sets no rule for comments."));
});

const CLAIM_DEFINITIONS = [
  {
    definition: { path: "src/jobs.ts", name: "runJob", line: 20 },
    references: [
      { path: "src/other.ts", line: 3 },
      { path: "src/more.ts", line: 8 },
      { path: "test/jobs.test.ts", line: 2 },
      { path: "config/tools.yml", line: 5 },
      { path: "src/string.ts", line: 11 },
      { path: "src/sixth.ts", line: 14 },
    ],
  },
  { definition: { path: "src/old.ts", name: "oldParser", line: 4 }, references: [] },
];

function findingReport(number, text) {
  return [
    "Review: claims checked.",
    "",
    `${number}. ${text}`,
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
}

function claimList(composed) {
  const start = composed.indexOf("Unused-code claims checked against the whole-repository reference search:");
  const end = composed.indexOf("Excluded inputs (not reviewed):");
  return composed.slice(start, end === -1 ? undefined : end);
}

test("each word of the claim list is detected and near-miss words are not", () => {
  for (const word of ["unused", "dead", "never called", "unreferenced", "not referenced", "no caller"]) {
    const report = findingReport(1, `src/jobs.ts:20 runJob is ${word}.`);
    assert.equal(unusedCodeClaims(report, CLAIM_DEFINITIONS).length, 1, word);
  }
  for (const word of ["deadline", "undecided", "used elsewhere"]) {
    const report = findingReport(1, `src/jobs.ts:20 runJob is ${word}.`);
    assert.equal(unusedCodeClaims(report, CLAIM_DEFINITIONS).length, 0, word);
  }
});

test("a claim extracts the numbered finding and each definition it names", () => {
  const report = findingReport(3, "src/jobs.ts:20 runJob and src/old.ts:4 oldParser are both unreferenced.");
  const claims = unusedCodeClaims(report, CLAIM_DEFINITIONS);
  assert.deepEqual(claims.map((claim) => claim.definition.name).sort(), ["oldParser", "runJob"]);
  assert.deepEqual(claims.map((claim) => claim.finding), [3, 3]);
});

test("an unnumbered remark is not a claim", () => {
  const report = [
    "Review: noted.",
    "",
    "## Notes (not findings)",
    "",
    "- src/jobs.ts:20 runJob is unused.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.equal(unusedCodeClaims(report, CLAIM_DEFINITIONS).length, 0);
});

test("a claim the search contradicts is appended with the references and marked", () => {
  const composed = composeDiffResult(
    findingReport(1, "src/jobs.ts:20 runJob is unused and should be removed."),
    [],
    CLAIM_DEFINITIONS,
    [],
    "Reviewed by p/m in a read-only session.",
  );
  assert.ok(claimList(composed).includes(
    "- Finding 1 calls runJob at src/jobs.ts:20 unused or dead; the search lists 6 references: src/other.ts:3, src/more.ts:8, test/jobs.test.ts:2, config/tools.yml:5, src/string.ts:11; contradicted.",
  ));
});

test("a claim the search cannot contradict states that the search found none", () => {
  const composed = composeDiffResult(
    findingReport(2, "src/old.ts:4 oldParser is dead code."),
    [],
    CLAIM_DEFINITIONS,
    [],
    "Reviewed by p/m in a read-only session.",
  );
  assert.ok(claimList(composed).includes(
    "- Finding 2 calls oldParser at src/old.ts:4 unused or dead; the search lists no references.",
  ));
  assert.equal(composed.includes("contradicted"), false);
});

test("a claim naming no changed definition and a finding without a claim word append nothing", () => {
  const other = composeDiffResult(
    findingReport(1, "src/misc.ts:9 helperThing is unused."),
    [],
    CLAIM_DEFINITIONS,
    [],
    "Reviewed by p/m in a read-only session.",
  );
  assert.equal(other.includes("Unused-code claims"), false);
  const plain = composeDiffResult(
    findingReport(1, "src/jobs.ts:20 runJob drops the guard and the caller at src/other.ts:3 receives null."),
    [],
    CLAIM_DEFINITIONS,
    [],
    "Reviewed by p/m in a read-only session.",
  );
  assert.equal(plain.includes("Unused-code claims"), false);
});

test("the claim list follows the report and precedes the excluded list", () => {
  const composed = composeDiffResult(
    findingReport(1, "src/old.ts:4 oldParser is dead code."),
    [],
    CLAIM_DEFINITIONS,
    [input("blob.bin", null, { status: "untracked", excluded: "binary" })],
    "Reviewed by p/m in a read-only session.",
  );
  const reportAt = composed.indexOf("dead code");
  const claimsAt = composed.indexOf("Unused-code claims");
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  assert.ok(reportAt < claimsAt);
  assert.ok(claimsAt < excludedAt);
});

test("claim lines cap at twenty entries", () => {
  const findings = Array.from({ length: 22 }, (_, index) => `${index + 1}. src/old.ts:4 oldParser is dead code.`);
  const report = ["Review: many claims.", "", ...findings, "", "## Not verified", "", "- Nothing else came up."].join("\n");
  const composed = composeDiffResult(report, [], CLAIM_DEFINITIONS, [], "Reviewed by p/m in a read-only session.");
  const list = claimList(composed);
  assert.equal(list.split("\n").filter((line) => line.startsWith("- Finding ")).length, 20);
  assert.ok(list.includes("- … and 2 more not shown."));
});

test("an unused-code claim does not depend on how the report cites the definition", () => {
  const report = findingReport(1, "The block at src/jobs.ts:18-22 makes runJob unused.");
  assert.equal(unusedCodeClaims(report, CLAIM_DEFINITIONS).length, 1);
  const exact = findingReport(1, "src/jobs.ts:20 runJob is unused.");
  assert.equal(unusedCodeClaims(exact, CLAIM_DEFINITIONS).length, 1);
});

const COMMAND_FACTS = {
  commands: [
    { command: "npm run lint", where: "frontend/app/package.json scripts" },
    { command: "npm run test", where: "frontend/app/package.json scripts" },
  ],
  configFiles: ["frontend/app/eslint.config.mjs"],
};

function commandList(composed) {
  const start = composed.indexOf("Project commands the report did not mention:");
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  return composed.slice(start, excludedAt === -1 ? undefined : excludedAt);
}

test("commands the report never mentions are appended under their own heading", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    COMMAND_FACTS,
  );
  assert.ok(composed.includes("Project commands the report did not mention:"));
  assert.ok(commandList(composed).includes("- npm run lint (defined in frontend/app/package.json scripts)"));
  assert.ok(commandList(composed).includes("- npm run test (defined in frontend/app/package.json scripts)"));
});

test("a command the report names is not appended", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT.replace("deadline guard", "lint script"),
    [],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    COMMAND_FACTS,
  );
  assert.ok(commandList(composed).includes("- npm run lint") === false);
  assert.ok(commandList(composed).includes("- npm run test"));
});

test("the unmentioned command list precedes the excluded list and caps at twenty entries", () => {
  const many = Array.from({ length: 24 }, (_, index) => ({
    command: `npm run job${index}`,
    where: `package${index}.json scripts`,
  }));
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [],
    [],
    [input("blob.bin", null, { status: "untracked", excluded: "binary" })],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    { commands: many, configFiles: [] },
  );
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  const commandsAt = composed.indexOf("Project commands the report did not mention:");
  assert.ok(commandsAt > 0 && commandsAt < excludedAt);
  const shown = commandList(composed).split("\n").filter((line) => /^- npm run job\d+ /.test(line));
  assert.equal(shown.length, 20);
  assert.ok(commandList(composed).includes("- … and 4 more not shown."));
});

test("no command heading appears when the facts list no command", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
    1,
    undefined,
    { commands: [], configFiles: ["eslint.config.mjs"] },
  );
  assert.equal(composed.includes("Project commands the report did not mention"), false);
});

test("one tracked patch plus two untracked path-only listings count as one patch, not three", () => {
  const inputs = [
    input("src/tracked.ts", "x".repeat(50)),
    input("notes.md", null, { status: "untracked", content: "# Notes" }),
    input("todo.md", null, { status: "untracked", content: "- todo" }),
  ];
  assert.deepEqual(coverageCounts(inputs), {
    total: 3,
    offered: 1,
    withoutPatch: 2,
    reasons: { "untracked, listed by path only": 2 },
  });
  assert.equal(
    coverageLine(coverageCounts(inputs), 1),
    "Coverage: 3 changed paths, 1 offered with its patch, 2 listed without one (2 untracked, listed by path only). 1 batch.",
  );
});

test("the coverage line states no patches sent when nothing was attempted", () => {
  const line = coverageLine(
    { total: 438, offered: 6, withoutPatch: 432, reasons: { "by the size limit": 432 } },
    28,
    { planned: 28, attempted: 0, completed: 0, failed: 0, deferred: 28, patchesSent: 0 },
  );
  assert.equal(
    line,
    "Coverage: 438 changed paths, 6 offered with their patch, 432 listed without one (432 by the size limit). 28 batches planned, none attempted. No patches sent.",
  );
});

test("the coverage line distinguishes planned, attempted, completed, failed, and deferred batches", () => {
  const line = coverageLine(
    { total: 12, offered: 3, withoutPatch: 9, reasons: {} },
    6,
    { planned: 6, attempted: 1, completed: 0, failed: 1, deferred: 5, patchesSent: 3 },
  );
  assert.equal(
    line,
    "Coverage: 12 changed paths, 3 offered with their patch, 9 listed without one. 6 batches planned, 1 attempted, 0 completed, 1 failed, 5 deferred.",
  );
});

test("the coverage line keeps its format when every planned batch was attempted and completed", () => {
  const line = coverageLine(
    { total: 2, offered: 2, withoutPatch: 0, reasons: {} },
    3,
    { planned: 3, attempted: 3, completed: 3, failed: 0, deferred: 0, patchesSent: 2 },
  );
  assert.equal(line, "Coverage: 2 changed paths, 2 offered with their patch, 0 listed without one. 3 batches.");
});

test("inputs listed by path only are named with their reason under their own list", () => {
  const inputs = [
    input("src/tracked.ts", "x".repeat(50)),
    input("notes.md", null, { status: "untracked", content: "# Notes" }),
  ];
  const composed = composeDiffResult(ONE_FINDING_REPORT, [], [], inputs, "Reviewed by p/m in a read-only session.");
  const listAt = composed.indexOf("Listed by path only (no patch offered):");
  const excludedAt = composed.indexOf("Excluded inputs (not reviewed):");
  assert.ok(listAt > 0);
  assert.ok(excludedAt === -1 || excludedAt < listAt);
  assert.ok(composed.includes("- notes.md (untracked): untracked, listed by path only"));
});

test("a patch omitted by the size limit is named in the path-only list", () => {
  const composed = composeDiffResult(
    ONE_FINDING_REPORT,
    [],
    [],
    [input("small.ts", "x".repeat(90)), input("big.ts", "y".repeat(199900))],
    "Reviewed by p/m in a read-only session.",
    1,
    new Set(["big.ts"]),
  );
  assert.ok(composed.includes("- big.ts (unstaged): by the size limit"));
});

const NO_FINDINGS_REPORT = [
  "Review: no defects found in the request path.",
].join("\n");

const UNNUMBERED_FINDING_REPORT = [
  "Review: one defect found in the request path.",
  "",
  "- src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects and no error reaches the caller.",
].join("\n");

test("a clean zero-finding report with appended lists reports no shape issue", () => {
  const inputs = [
    input("blob.bin", null, { status: "untracked", excluded: "binary" }),
    input("notes.md", null, { status: "untracked", content: "# Notes" }),
  ];
  const composed = composeDiffResult(
    NO_FINDINGS_REPORT,
    [
      { path: "src/offered.ts", line: 5, text: "validate the input first" },
      LIMIT_COMMENT,
    ],
    [{ definition: { path: "src/offered.ts", name: "runJob", line: 20 }, references: [{ path: "src/other.ts", line: 3 }] }],
    inputs,
    "Reviewed by p/m in a read-only session.",
  );
  assert.equal(composed.includes("no_numbered_findings"), false);
  assert.equal(composed.includes("Shape issues the reviewer did not fix:"), false);
  assert.match(composed, /\nReview: 0 findings, no shape issues, see "Not verified" at the end\n/);
  assert.ok(composed.includes("Added comments the reviewer did not address:"));
  assert.ok(composed.includes("Changed definitions the reviewer did not trace:"));
  assert.ok(composed.includes("Documented limits not reported as defects:"));
  assert.ok(composed.includes("Listed by path only (no patch offered):"));
  assert.ok(composed.includes("## Not verified"));
});

test("a genuine unnumbered finding in the reviewer's report still reports no_numbered_findings", () => {
  const composed = composeDiffResult(
    UNNUMBERED_FINDING_REPORT,
    [{ path: "src/offered.ts", line: 5, text: "validate the input first" }],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
  );
  assert.equal(composed.includes("no_numbered_findings"), true);
  assert.ok(composed.includes("Shape issues the reviewer did not fix:"));
});

test("the shape-issues block sits between the summary and the reviewer's report, with appended lists last", () => {
  const composed = composeDiffResult(
    UNNUMBERED_FINDING_REPORT,
    [{ path: "src/offered.ts", line: 5, text: "validate the input first" }],
    [],
    [],
    "Reviewed by p/m in a read-only session.",
  );
  const coverageAt = composed.indexOf("Coverage:");
  const reviewAt = composed.indexOf("Review:");
  const blockAt = composed.indexOf("Shape issues the reviewer did not fix:");
  const reportAt = composed.indexOf("removes the deadline guard");
  const commentsAt = composed.indexOf("Added comments the reviewer did not address:");
  assert.ok(coverageAt !== -1 && coverageAt < reviewAt);
  assert.ok(reviewAt < blockAt && blockAt < reportAt && reportAt < commentsAt);
});

test("an all-excluded diff states why nothing was reviewed without a batch or a child", () => {
  const inputs = [
    input("a.bin", null, { excluded: "binary" }),
    input("b.log", null, { status: "untracked", excluded: "too large" }),
    input("gone.ts", null, { excluded: "unreadable: EACCES" }),
  ];
  const result = allExcludedResult(inputs);
  assert.match(
    result,
    /^Coverage: 3 changed paths, 0 offered with their patch, 3 listed without one \(1 binary, 1 too large, 1 unreadable\)\. 0 batches planned, none attempted\. No patches sent\./,
  );
  assert.ok(result.includes("Nothing was reviewed: every changed input was excluded."));
  assert.ok(result.includes("- a.bin (unstaged): binary"));
  assert.ok(result.includes("- b.log (untracked): too large"));
  assert.ok(result.includes("- gone.ts (unstaged): unreadable: EACCES"));
});
