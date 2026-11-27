import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const {
  flowPrompt,
  unresolvedHandoffs,
  flowVerdict,
  traceLine,
  flowWords,
  flowEntryPoints,
  findFlowEntryPoints,
  MAX_FLOW_ENTRY_POINTS,
  MAX_FLOW_REPAIRS,
  VERIFIED_HANDOFFS_HEADING,
  UNRESOLVED_HANDOFFS_HEADING,
  repairNeeded,
  flowRepairPrompt,
  composeFlowReport,
} = await import("../dist/flow-review.js");

const { NOT_FINDINGS_HEADING_TEXT } = await import("../dist/report-shape.js");

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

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

test("prompt asks for the not-verified heading, one numbering sequence, and short findings", () => {
  const prompt = flowPrompt("behavior", ["src/a.ts:10"]);
  assert.ok(prompt.includes("## Not verified"));
  assert.ok(prompt.includes("one sequence"));
  assert.ok(prompt.includes("one or two sentences"));
  assert.ok(prompt.includes("one-line verdict"));
});

test("prompt requires a wrong outcome for every finding and routes the rest to the notes heading", () => {
  const prompt = flowPrompt("behavior", ["src/a.ts:10"]);
  assert.ok(prompt.includes(`## ${NOT_FINDINGS_HEADING_TEXT}`));
  assert.ok(prompt.includes("wrong"));
  assert.ok(prompt.includes("hardening"));
  assert.ok(prompt.includes("style remark"));
  assert.ok(prompt.includes("never number"));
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

test("traceLine names each verdict in plain words", () => {
  assert.equal(traceLine("traced"), "Trace: complete");
  assert.equal(traceLine("partial"), "Trace: partial");
  assert.equal(traceLine("undeclared"), "Trace: the reviewer did not declare its handoffs");
});

test("the repair budget is one turn", () => {
  assert.equal(MAX_FLOW_REPAIRS, 1);
});

test("repairNeeded is true only for an undeclared verdict within the repair budget", () => {
  assert.equal(repairNeeded("undeclared", 0), true);
  assert.equal(repairNeeded("undeclared", 1), false);
  assert.equal(repairNeeded("undeclared", 2), false);
  assert.equal(repairNeeded("traced", 0), false);
  assert.equal(repairNeeded("partial", 0), false);
});

test("flowRepairPrompt asks for only the two sections with both-side citations and what was looked for", () => {
  const prompt = flowRepairPrompt();
  assert.ok(prompt.includes(`## ${VERIFIED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes(`## ${UNRESOLVED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes("both sides"));
  assert.ok(prompt.includes("what you looked for"));
  assert.ok(prompt.includes("only"));
});

test("composeFlowReport appends the handoff sections of the repair to the original report", () => {
  const original = "Findings:\n1. src/x.ts:9 swallows the result";
  const repair = [
    "Some closing note about what was not verified.",
    "",
    "## Verified handoffs",
    "- src/queue.py:7 -> src/jobs.py:1",
    "",
    "## Unresolved handoffs",
    "- src/api.ts:40 -> consumer unknown: searched src/consumers/**, found nothing",
  ].join("\n");
  const composed = composeFlowReport(original, repair);
  assert.ok(composed.startsWith(original));
  assert.ok(composed.includes("## Verified handoffs\n- src/queue.py:7 -> src/jobs.py:1"));
  assert.ok(
    composed.includes("## Unresolved handoffs\n- src/api.ts:40 -> consumer unknown: searched src/consumers/**, found nothing"),
  );
  assert.ok(!composed.includes("Some closing note"));
  assert.equal(flowVerdict(composed), "partial");
});

test("composeFlowReport returns the original when the repair declares no handoff sections", () => {
  const original = "Findings:\n1. src/x.ts:9 swallows the result";
  assert.equal(composeFlowReport(original, "I still cannot name the handoffs."), original);
  assert.equal(composeFlowReport(original, ""), original);
});

test("composeFlowReport keeps an empty section as its heading line", () => {
  const composed = composeFlowReport("Findings.", "## Unresolved handoffs\nNone.");
  assert.ok(composed.includes("## Unresolved handoffs"));
  assert.equal(flowVerdict("## Unresolved handoffs\nNone."), "undeclared");
});

test("flowWords keeps only words of four letters or more, five at most, in request order", () => {
  assert.deepEqual(flowWords("Trace the saved document export flow"), ["Trace", "saved", "document", "export", "flow"]);
  assert.deepEqual(flowWords("add it up now, then fix login"), ["then", "login"]);
  assert.deepEqual(flowWords("go do it"), []);
  assert.deepEqual(flowWords("export flow export again"), ["export", "flow", "again"]);
});

test("flowEntryPoints parses grep output into path:line, dedupes and caps", () => {
  const output = [
    "src/queue.py:3:    persist_job(job_id)",
    "src/jobs.py:1:def persist_job(job_id):",
    "src/queue.py:3:    persist_job(job_id)",
    "node_modules/x.js:1:persist_job",
  ].join("\n");
  assert.deepEqual(flowEntryPoints("trace persist job", output), ["src/queue.py:3", "src/jobs.py:1"]);
});

test("flowEntryPoints caps the list at the named maximum", () => {
  assert.equal(MAX_FLOW_ENTRY_POINTS, 30);
  const output = Array.from({ length: 40 }, (_, index) => `src/f${index}.py:1:persist_job`).join("\n");
  assert.equal(flowEntryPoints("trace persist job", output).length, MAX_FLOW_ENTRY_POINTS);
});

test("flowEntryPoints returns nothing when the request has no searchable word", () => {
  assert.deepEqual(flowEntryPoints("go do it", "src/a.py:1:x"), []);
});

test("findFlowEntryPoints searches a real repository without leaving it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-flow-"));
  try {
    const checkout = path.join(root, "checkout");
    await mkdir(path.join(checkout, "src"), { recursive: true });
    await mkdir(path.join(checkout, "node_modules"), { recursive: true });
    await writeFile(path.join(checkout, "src", "jobs.py"), "def persist_job(job_id):\n    return job_id\n");
    await writeFile(path.join(checkout, "src", "queue.py"), "from jobs import persist_job\n\npersist_job('1')\n");
    await writeFile(path.join(checkout, "node_modules", "x.js"), "persist_job();\n");
    const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    git("add", "--", ".");
    const found = await findFlowEntryPoints(checkout, "trace the persist job flow");
    assert.ok(found.includes("src/queue.py:3"), `missing caller src/queue.py:3 in ${JSON.stringify(found)}`);
    assert.ok(found.includes("src/jobs.py:1"), `missing definition src/jobs.py:1 in ${JSON.stringify(found)}`);
    assert.ok(!found.some((entry) => entry.startsWith("node_modules/")));
    assert.deepEqual(await findFlowEntryPoints(checkout, "zzzqqx yyywwv"), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
