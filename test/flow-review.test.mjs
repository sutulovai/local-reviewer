import assert from "node:assert/strict";
import { test } from "node:test";

const { flowPrompt, unresolvedHandoffs, flowVerdict, VERIFIED_HANDOFFS_HEADING, UNRESOLVED_HANDOFFS_HEADING } =
  await import("../dist/flow-review.js");

test("prompt states the request and the standing reviewer rules", () => {
  const prompt = flowPrompt("upload of a saved document", ["src/api.ts:10"]);
  assert.ok(prompt.includes("upload of a saved document"));
  assert.ok(prompt.includes("read, glob, and grep"));
  assert.ok(prompt.includes("trigger"));
  assert.ok(prompt.includes("expected behavior"));
  assert.ok(prompt.includes("actual behavior"));
  assert.ok(prompt.includes("Write no comments"));
});

test("prompt lists given candidate entry points", () => {
  const prompt = flowPrompt("behavior", ["src/a.ts:10", "src/b.ts:20"]);
  assert.ok(prompt.includes("src/a.ts:10"));
  assert.ok(prompt.includes("src/b.ts:20"));
  assert.ok(!prompt.includes("No candidate entry points"));
});

test("prompt tells the reviewer to locate the trigger itself when no candidates exist", () => {
  const prompt = flowPrompt("behavior", []);
  assert.ok(prompt.includes("No candidate entry points"));
  assert.ok(prompt.includes("locate the trigger"));
});

test("prompt requires both-side citations, the two headings, no conclusion from unresolved, and the not-verified ending", () => {
  const prompt = flowPrompt("behavior", ["src/a.ts:10"]);
  assert.ok(prompt.includes("on both sides"));
  assert.ok(prompt.includes(`## ${VERIFIED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes(`## ${UNRESOLVED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes("what you looked for"));
  assert.ok(prompt.includes("do not conclude the result works or is broken"));
  assert.ok(prompt.includes("did not verify"));
});

test("unresolvedHandoffs returns only the unresolved citations when both sections exist", () => {
  const report = [
    "## Verified handoffs",
    "- src/queue.ts:12 enqueues; src/worker.ts:30 consumes",
    "",
    "## Unresolved handoffs",
    "- src/api.ts:40 -> consumer unknown: searched src/consumers/** for persist, found nothing",
  ].join("\n");
  assert.deepEqual(unresolvedHandoffs(report), ["src/api.ts:40"]);
});

test("unresolvedHandoffs returns an empty list when only the verified section has citations", () => {
  const report = ["## Verified handoffs", "- src/queue.ts:12 enqueues; src/worker.ts:30 consumes"].join("\n");
  assert.deepEqual(unresolvedHandoffs(report), []);
});

test("unresolvedHandoffs returns the citations when only the unresolved section exists", () => {
  const report = ["## Unresolved handoffs", "- src/api.ts:40 -> consumer unknown: nothing found"].join("\n");
  assert.deepEqual(unresolvedHandoffs(report), ["src/api.ts:40"]);
});

test("unresolvedHandoffs returns null when neither section exists", () => {
  assert.equal(unresolvedHandoffs("Verdict: partial\n\nFindings:\n- src/x.ts:9 broken"), null);
});

test("unresolvedHandoffs returns null when the verified section declares no citations", () => {
  const report = ["## Verified handoffs", "No handoffs connected."].join("\n");
  assert.equal(unresolvedHandoffs(report), null);
});

test("unresolvedHandoffs stops the section at the next heading and reads plain headings", () => {
  const report = [
    "Verified handoffs",
    "- src/queue.ts:12 enqueues; src/worker.ts:30 consumes",
    "",
    "Unresolved handoffs",
    "- src/api.ts:40 -> consumer unknown",
    "",
    "## Findings",
    "1. src/x.ts:9 consumer swallows the result",
  ].join("\n");
  assert.deepEqual(unresolvedHandoffs(report), ["src/api.ts:40"]);
});

test("flowVerdict is traced when a handoff is verified and none is unresolved", () => {
  const report = ["## Verified handoffs", "- src/queue.ts:12 -> src/worker.ts:30"].join("\n");
  assert.equal(flowVerdict(report), "traced");
});

test("flowVerdict is partial when an unresolved handoff is listed", () => {
  const report = [
    "## Verified handoffs",
    "- src/queue.ts:12 -> src/worker.ts:30",
    "",
    "## Unresolved handoffs",
    "- src/api.ts:40 -> consumer unknown",
  ].join("\n");
  assert.equal(flowVerdict(report), "partial");
});

test("flowVerdict is partial when only an unresolved handoff exists", () => {
  const report = ["## Unresolved handoffs", "- src/api.ts:40 -> consumer unknown"].join("\n");
  assert.equal(flowVerdict(report), "partial");
});

test("flowVerdict is undeclared when the report declares no handoffs", () => {
  assert.equal(flowVerdict("Verdict: partial\n\nFindings:\n- src/x.ts:9 broken"), "undeclared");
});

test("flowVerdict is traced when the unresolved section declares nothing and one handoff is verified", () => {
  const report = ["## Verified handoffs", "- src/queue.ts:12 -> src/worker.ts:30", "## Unresolved handoffs", "None."].join(
    "\n",
  );
  assert.equal(flowVerdict(report), "traced");
});

test("flowVerdict is undeclared when an empty unresolved section has no verified handoff", () => {
  const report = ["## Unresolved handoffs", "None."].join("\n");
  assert.equal(flowVerdict(report), "undeclared");
});
