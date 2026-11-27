import assert from "node:assert/strict";
import { test } from "node:test";

const { addedCommentLocations } = await import("../dist/index.js");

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
    { path: "calc.py", line: 2 },
    { path: "calc.py", line: 3 },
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
    { path: "f.ts", line: 2 },
    { path: "f.ts", line: 12 },
  ]);
});

test("file headers are not comment lines", () => {
  const patch = [
    "diff --git a/notes.md b/notes.md",
    "--- /dev/null",
    "+++ b/notes.md",
    "@@ -0,0 +1,2 @@",
    "+# hello",
    "+world",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("notes.md", patch), [{ path: "notes.md", line: 1 }]);
});

test("a plus line with trailing code is not a comment", () => {
  const patch = [
    "@@ -1,1 +1,2 @@",
    "+total = sum(values)  # add everything up",
    "+# summary",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("calc.py", patch), [{ path: "calc.py", line: 2 }]);
});
