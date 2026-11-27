import assert from "node:assert/strict";
import { test } from "node:test";

const { addedCommentLocations } = await import("../dist/comment-lines.js");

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
    "diff --git a/fresh.py b/fresh.py",
    "--- /dev/null",
    "+++ b/fresh.py",
    "@@ -0,0 +1,2 @@",
    "+# hello",
    "+world",
  ].join("\n");
  assert.deepEqual(addedCommentLocations("fresh.py", patch), [{ path: "fresh.py", line: 1 }]);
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
  assert.deepEqual(addedCommentLocations("flow.yml", patch), [{ path: "flow.yml", line: 4 }]);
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
  assert.deepEqual(addedCommentLocations("Dockerfile", dockerfile), [{ path: "Dockerfile", line: 2 }]);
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
  assert.deepEqual(addedCommentLocations("calc.py", patch), [{ path: "calc.py", line: 2 }]);
});
