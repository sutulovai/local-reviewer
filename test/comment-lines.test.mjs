import assert from "node:assert/strict";
import { test } from "node:test";

const { addedCommentLocations, candidateLimitComments, unaddressedComments } = await import("../dist/comment-lines.js");

test("collects added comment lines and skips added code", () => {
  const patch = [
    "diff --git a/calc.py b/calc.py",
    "index 1111111..2222222 100644",
    "--- a/calc.py",
    "+++ b/calc.py",
    "@@ -1,3 +1,4 @@",
    " def add(a, b):",
    "+# validate the input first",
    "+    # range check",
    "+    return a + b",
    " print(add(1, 2))",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("calc.py", patch), [
    { path: "calc.py", line: 2, text: "# validate the input first" },
    { path: "calc.py", line: 3, text: "# range check" },
  ]);
});

test("line numbers continue from the second hunk header", () => {
  const patch = [
    "@@ -1,2 +1,3 @@",
    " one",
    "+// first note",
    "+ two",
    "@@ -10,2 +11,3 @@",
    " eleven",
    "+/* second note */",
    "+ third()",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("f.ts", patch), [
    { path: "f.ts", line: 2, text: "// first note" },
    { path: "f.ts", line: 12, text: "/* second note */" },
  ]);
});

test("file headers are not comment lines", () => {
  const patch = [
    "diff --git a/fresh.py b/fresh.py",
    "--- /dev/null",
    "+++ b/fresh.py",
    "@@ -0,0 +1,2 @@",
    "+# hello",
    "+world",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("fresh.py", patch), [{ path: "fresh.py", line: 1, text: "# hello" }]);
});

test("a Markdown heading is not a comment line", () => {
  const patch = [
    "diff --git a/notes.md b/notes.md",
    "--- a/notes.md",
    "+++ b/notes.md",
    "@@ -1,2 +1,3 @@",
    " intro",
    "+# Heading",
    "+body text",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("notes.md", patch), []);
});

test("a YAML list item is not a comment line", () => {
  const patch = [
    "diff --git a/flow.yml b/flow.yml",
    "--- a/flow.yml",
    "+++ b/flow.yml",
    "@@ -1,2 +1,4 @@",
    " key: value",
    "+- list entry",
    "+* starred entry",
    "+# real comment",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("flow.yml", patch), [{ path: "flow.yml", line: 4, text: "# real comment" }]);
});

test("a Dockerfile hash line is a comment and an unknown extension is never scanned", () => {
  const dockerfile = [
    "diff --git a/Dockerfile b/Dockerfile",
    "--- a/Dockerfile",
    "+++ b/Dockerfile",
    "@@ -1,2 +1,3 @@",
    " FROM alpine",
    "+# pin the base image",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("Dockerfile", dockerfile), [
    { path: "Dockerfile", line: 2, text: "# pin the base image" },
  ]);
  const spreadsheet = [
    "diff --git a/data.csv b/data.csv",
    "--- a/data.csv",
    "+++ b/data.csv",
    "@@ -1,2 +1,3 @@",
    " a,b",
    "+# not a comment header",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("data.csv", spreadsheet), []);
});

test("a plus line with trailing code is not a comment", () => {
  const patch = [
    "@@ -1,1 +1,2 @@",
    "+total = sum(values)  # add everything up",
    "+# summary",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("calc.py", patch), [{ path: "calc.py", line: 2, text: "# summary" }]);
});

test("a comment naming a limit and a revisit condition is a candidate", () => {
  const comments = [
    { path: "src/export.ts", line: 4, text: "known limitation: at most 100 entries; revisit when the UI supports pagination" },
    { path: "src/sync.ts", line: 9, text: "does not handle deletes; revisit once the v2 API ships" },
    { path: "src/load.ts", line: 2, text: "placeholder pagination; revisit after the backfill migration" },
    { path: "src/api.ts", line: 6, text: "approximate count; if usage exceeds the plan, move to the batch endpoint" },
  ];
  assert.deepEqual(candidateLimitComments(comments), comments);
});

test("a limit without a tying word is not a candidate", () => {
  const comments = [{ path: "src/export.ts", line: 4, text: "at most 100 entries are returned" }];
  assert.deepEqual(candidateLimitComments(comments), []);
});

test("a tying word without a count, threshold, date, version, or event is not a candidate", () => {
  const comments = [{ path: "src/export.ts", line: 4, text: "revisit when the export grows unwieldy" }];
  assert.deepEqual(candidateLimitComments(comments), []);
});

test("a comment that only explains why the code exists is not a candidate", () => {
  const comments = [
    { path: "src/api.ts", line: 2, text: "WORKAROUND: retry until the indexer catches up; the API has no bulk endpoint" },
    { path: "src/api.ts", line: 5, text: "# validate the input first" },
    { path: "src/cache.ts", line: 9, text: "INVARIANT: the cache must be warm before the first request is served" },
    { path: "src/db.ts", line: 3, text: "INCIDENT: the 2026-10-01 outage started here; do not remove the guard" },
  ];
  assert.deepEqual(candidateLimitComments(comments), []);
});

test("a limit and its condition on separate added lines are not candidates", () => {
  const comments = [
    { path: "src/sync.ts", line: 3, text: "only supports JSON payloads for now" },
    { path: "src/sync.ts", line: 4, text: "revisit when the exporter needs XML" },
  ];
  assert.deepEqual(candidateLimitComments(comments), []);
});

test("a comment cited inside a range is addressed and an uncited one is still listed", () => {
  const comments = [
    { path: "src/a.ts", line: 12, text: "// note" },
    { path: "src/a.ts", line: 30, text: "// other" },
  ];
  const report = "1. src/a.ts:10-15 removes the guard, so the note no longer holds.";
  assert.deepEqual(unaddressedComments(report, comments), [{ path: "src/a.ts", line: 30, text: "// other" }]);
  assert.deepEqual(unaddressedComments("cites src/a.ts:12 only", comments), [
    { path: "src/a.ts", line: 30, text: "// other" },
  ]);
});

test("a combined hunk after a normal hunk is excluded and the normal hunk keeps its lines", () => {
  const patch = [
    "@@ -1,3 +1,4 @@",
    " base",
    "+# real note",
    " tail",
    "@@@ -1,3 -1,3 +1,9 @@@",
    "++<<<<<<< HEAD",
    "+ # right note",
    "+ right",
    "++=======",
    "++>>>>>>> side",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("conf.py", patch), [
    { path: "conf.py", line: 2, text: "# real note" },
  ]);
});

test("a combined-only unmerged patch reports no comment lines", () => {
  const patch = [
    "diff --cc conf.py",
    "index 86c604a,00ec04b..0000000",
    "--- a/conf.py",
    "+++ b/conf.py",
    "@@@ -1,3 -1,3 +1,9 @@@",
    "++<<<<<<< HEAD",
    " +left",
    "+ # right note",
    " +def helper():",
    "++>>>>>>> side",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("conf.py", patch), []);
});
