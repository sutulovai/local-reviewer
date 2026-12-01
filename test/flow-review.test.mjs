import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const {
  flowPrompt,
  entryPointsInput,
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

const { finishFlowReport } = await import("../dist/index.js");

function flowHost(turn) {
  return {
    ctx: {
      session: {
        prompt: async () => {},
        wait: async () => {},
        context: turn,
        interrupt: async () => {},
      },
    },
  };
}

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

test("entryPointsInput returns nothing when the input has no entryPoints", () => {
  assert.equal(entryPointsInput({ flow: "behavior" }), undefined);
  assert.equal(entryPointsInput({}), undefined);
});

test("entryPointsInput accepts path:line values next to a flow", () => {
  assert.deepEqual(entryPointsInput({ flow: "behavior", entryPoints: ["src/a.ts:10", "b.py:1", "src/a.ts:10"] }), {
    ok: true,
    points: ["src/a.ts:10", "b.py:1"],
  });
});

test("entryPointsInput rejects an invalid list with a reason", () => {
  const rejected = (input) => entryPointsInput(input);
  assert.equal(rejected({ entryPoints: ["a.py:1"] }).reason, "entryPoints requires flow");
  assert.equal(rejected({ flow: "b", entryPoints: [] }).reason, "entryPoints must hold at least one path:line");
  assert.equal(rejected({ flow: "b", entryPoints: "a.py:1" }).reason, "entryPoints must hold at least one path:line");
  assert.equal(
    rejected({ flow: "b", entryPoints: ["a.py:1", "a.py"] }).reason,
    'entryPoints entries must be path:line with a positive line; got "a.py"',
  );
  assert.equal(
    rejected({ flow: "b", entryPoints: ["a.py:0"] }).reason,
    'entryPoints entries must be path:line with a positive line; got "a.py:0"',
  );
  assert.equal(
    rejected({ flow: "b", entryPoints: Array.from({ length: 31 }, (_, index) => `a.py:${index + 1}`) }).reason,
    "entryPoints accepts at most 30 path:line values",
  );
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

test("flowVerdict is undeclared when a handoff is verified but the unresolved section is missing", () => {
  const report = ["## Verified handoffs", "- src/queue.ts:12 -> src/worker.ts:30"].join("\n");
  assert.equal(flowVerdict(report), "undeclared");
});

test("flowVerdict is partial when the unresolved section names a missing worker without a citation", () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40 enqueues; src/queue.ts:12 persists",
    "",
    "## Unresolved handoffs",
    "- queue to worker: the worker process was not found in the repository",
  ].join("\n");
  assert.equal(flowVerdict(report), "partial");
});

test("the composed flow result stays partial and names the missing worker without a citation", async () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40 enqueues; src/queue.ts:12 persists",
    "",
    "## Unresolved handoffs",
    "- queue to worker: the worker process was not found in the repository",
  ].join("\n");
  const result = await finishFlowReport(flowHost(() => []).ctx, "child-1", Date.now(), report);
  assert.ok(result.content.includes("Trace: partial"), result);
  assert.ok(result.content.includes("the worker process was not found in the repository"), result);
});

test("a handoff whose two sides cite one location does not count as verified on both sides", () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40 -> src/api.ts:40",
    "",
    "## Unresolved handoffs",
    "None.",
  ].join("\n");
  assert.equal(flowVerdict(report), "undeclared");
});

test("one supported handoff next to a one-sided handoff is not a complete trace", () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40 -> src/queue.ts:12",
    "- src/worker.ts:30 -> src/worker.ts:30",
    "",
    "## Unresolved handoffs",
    "None.",
  ].join("\n");
  assert.equal(flowVerdict(report), "partial");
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

test("repairNeeded is true for an undeclared or partial verdict within the repair budget", () => {
  assert.equal(repairNeeded("undeclared", 0), true);
  assert.equal(repairNeeded("undeclared", 1), false);
  assert.equal(repairNeeded("undeclared", 2), false);
  assert.equal(repairNeeded("traced", 0), false);
  assert.equal(repairNeeded("partial", 0), true);
  assert.equal(repairNeeded("partial", 1), false);
});

test("flowRepairPrompt asks for only the two sections with both-side citations and what was looked for", () => {
  const prompt = flowRepairPrompt("undeclared");
  assert.ok(prompt.includes(`## ${VERIFIED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes(`## ${UNRESOLVED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes("both sides"));
  assert.ok(prompt.includes("what you looked for"));
  assert.ok(prompt.includes("only"));
  assert.ok(!prompt.includes("did not open"));
});

test("the repair for a partial trace tells the reviewer to read what it did not open before keeping a handoff unresolved", () => {
  const prompt = flowRepairPrompt("partial");
  assert.ok(prompt.includes(`## ${VERIFIED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes(`## ${UNRESOLVED_HANDOFFS_HEADING}`));
  assert.ok(prompt.includes("both sides"));
  assert.ok(prompt.includes("what you looked for"));
  assert.ok(prompt.includes("only"));
  assert.ok(prompt.includes("did not open"));
  assert.ok(prompt.includes("None"));
});

test("an empty unresolved list with a closing explanation counts as empty", () => {
  const lines = [
    "None. Every handoff listed above was connected by citing both sides.",
    "None — every handoff in the traced behavior connected on both sides.",
    "No unresolved handoffs remain: each hop above cites both sides.",
  ];
  for (const line of lines) {
    const report = ["## Verified handoffs", "- src/queue.ts:12 -> src/worker.ts:30", "", "## Unresolved handoffs", line].join(
      "\n",
    );
    assert.equal(flowVerdict(report), "traced", line);
  }
});

test("a line that continues the empty marker with other words states an unresolved handoff", () => {
  const lines = [
    "- None broken outright. The SSE publisher delivers only within one pod (finding 4).",
    "None at the code level — every hop above has matching artifacts on both sides.",
    "Nothing connects src/api.ts:40 to a consumer.",
  ];
  for (const line of lines) {
    const report = ["## Verified handoffs", "- src/queue.ts:12 -> src/worker.ts:30", "", "## Unresolved handoffs", line].join(
      "\n",
    );
    assert.equal(flowVerdict(report), "partial", line);
  }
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

test("a repair that adds only verified handoffs does not silently close the gaps", async () => {
  const original = "Findings:\n1. src/x.ts:9 swallows the result";
  const host = flowHost(() => [
    { type: "assistant", content: [{ type: "text", text: "## Verified handoffs\n- src/queue.ts:12 -> src/worker.ts:30" }] },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), original);
  assert.ok(!result.content.includes("Trace: complete"), result);
  assert.ok(result.content.includes("did not declare its handoffs"), result);
  assert.ok(result.content.includes("The trace cannot be counted as verified."), result);
  assert.ok(result.content.includes("src/queue.ts:12 -> src/worker.ts:30"), result);
});

test("a repair that adds no verified handoffs keeps the result not verified with the gaps listed", async () => {
  const original = "Findings:\n1. src/x.ts:9 swallows the result";
  const host = flowHost(() => [
    {
      type: "assistant",
      content: [
        {
          type: "text",
          text: "## Unresolved handoffs\n- src/api.ts:40 -> consumer unknown: searched src/consumers/**, found nothing",
        },
      ],
    },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), original);
  assert.ok(!result.content.includes("Trace: complete"), result);
  assert.ok(result.content.includes("Trace: partial"), result);
  assert.ok(result.content.includes("consumer unknown"), result);
});

test("an explicit empty unresolved section with supported two-sided handoffs is reviewer-declared complete", async () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40 -> src/queue.ts:12",
    "- src/queue.ts:12 -> src/worker.ts:30",
    "",
    "## Unresolved handoffs",
    "None.",
  ].join("\n");
  assert.equal(flowVerdict(report), "traced");
  const result = await finishFlowReport(flowHost(() => []).ctx, "child-1", Date.now(), report);
  assert.ok(result.content.includes("Trace: complete"), result);
  assert.ok(result.content.includes("The reviewer declared this trace complete"), result);
});

const PARTIAL_REPORT = [
  "Verdict: one hop is unconnected.",
  "",
  "## Findings",
  "1. src/x.ts:9 swallows the result.",
  "",
  "## Verified handoffs",
  "- src/queue.ts:12 -> src/worker.ts:30",
  "",
  "## Unresolved handoffs",
  "- Backoffice UI: I did not read frontend/backoffice/src/JobsPage.tsx.",
].join("\n");

function repairableHost(turn) {
  const prompts = [];
  return {
    prompts,
    ctx: {
      session: {
        prompt: async (input) => {
          prompts.push(input.text);
        },
        wait: async () => {},
        context: turn,
        interrupt: async () => {},
      },
    },
  };
}

function count(text, needle) {
  return text.split(needle).length - 1;
}

test("a partial trace gets one repair turn that tells the reviewer to read what it did not open", async () => {
  const host = repairableHost(() => [{ type: "assistant", content: [{ type: "text", text: "I could not connect them." }] }]);
  await finishFlowReport(host.ctx, "child-1", Date.now(), PARTIAL_REPORT);
  assert.equal(host.prompts.length, 1);
  assert.match(host.prompts[0], /did not open/);
});

test("a repair that connects the handoff makes the trace complete and replaces the first report's handoff sections", async () => {
  const reply = [
    "## Verified handoffs",
    "- src/queue.ts:12 -> src/worker.ts:30",
    "- JobsPage.tsx:8 -> src/api.ts:21",
    "",
    "## Unresolved handoffs",
    "None.",
  ].join("\n");
  const host = repairableHost(() => [{ type: "assistant", content: [{ type: "text", text: reply }] }]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), PARTIAL_REPORT);
  assert.ok(result.content.includes("Trace: complete"), JSON.stringify(result));
  assert.ok(result.content.includes("The reviewer declared this trace complete"), JSON.stringify(result));
  assert.ok(result.content.includes("JobsPage.tsx:8 -> src/api.ts:21"), JSON.stringify(result));
  assert.ok(!result.content.includes("did not read"), JSON.stringify(result));
  assert.equal(count(result.content, "## Unresolved handoffs"), 1, result);
  assert.equal(count(result.content, "## Verified handoffs"), 1, result);
  assert.ok(result.content.includes("src/x.ts:9 swallows the result"), JSON.stringify(result));
  assert.ok(!result.content.includes("The formatting repair did not complete"), JSON.stringify(result));
});

test("a repair that still leaves a handoff unresolved keeps the trace partial with that handoff named", async () => {
  const reply = [
    "## Verified handoffs",
    "- src/queue.ts:12 -> src/worker.ts:30",
    "",
    "## Unresolved handoffs",
    "- JobsPage.tsx:8 -> src/api.ts:21: searched src/api for the route, found nothing",
  ].join("\n");
  const host = repairableHost(() => [{ type: "assistant", content: [{ type: "text", text: reply }] }]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), PARTIAL_REPORT);
  assert.ok(result.content.includes("Trace: partial"), JSON.stringify(result));
  assert.ok(!result.content.includes("Trace: complete"), JSON.stringify(result));
  assert.ok(result.content.includes("searched src/api for the route, found nothing"), JSON.stringify(result));
  assert.equal(count(result.content, "## Unresolved handoffs"), 1, result);
});

test("a partial repair that declares no handoff keeps the trace partial and the first report unchanged", async () => {
  const host = repairableHost(() => [{ type: "assistant", content: [{ type: "text", text: "I could not connect them." }] }]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), PARTIAL_REPORT);
  assert.ok(result.content.includes("Trace: partial"), JSON.stringify(result));
  assert.ok(result.content.includes("did not read"), JSON.stringify(result));
  assert.ok(!result.content.includes("I could not connect them."), JSON.stringify(result));
  assert.ok(result.content.includes("The repair reply declared no handoffs"), JSON.stringify(result));
});

test("a same-file range written as a bare line number is a second location", () => {
  const report = [
    "## Verified handoffs",
    "- src/api.ts:40, body handled at :52-60",
    "",
    "## Unresolved handoffs",
    "None.",
  ].join("\n");
  assert.equal(flowVerdict(report), "traced");
});

test("a bare line number that repeats the cited location, or a time, is not a second location", () => {
  for (const line of ["- src/api.ts:40 -> :40", "- src/api.ts:40 runs at 10:30"]) {
    const report = ["## Verified handoffs", line, "", "## Unresolved handoffs", "None."].join("\n");
    assert.equal(flowVerdict(report), "undeclared", line);
  }
});

test("flowPrompt states an incomplete entry-point search instead of a bare empty list", () => {
  const failed = flowPrompt("persist the job flow", [], true);
  assert.ok(failed.includes("entry-point search failed"), failed);
  const partial = flowPrompt("persist the job flow", ["src/jobs.py:1"], true);
  assert.ok(partial.includes("entry-point search failed"), partial);
  const complete = flowPrompt("persist the job flow", [], false);
  assert.ok(!complete.includes("entry-point search failed"), complete);
});

test("the composed flow result states an incomplete entry-point search", async () => {
  const result = await finishFlowReport(
    flowHost(() => []).ctx,
    "child-1",
    Date.now(),
    "Report without handoff sections.",
    undefined,
    true,
  );
  assert.ok(result.content.includes("Entry-point search incomplete"), JSON.stringify(result));
});

test("a flow grep that fails partway marks the entry-point search incomplete", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-flow-fail-"));
  try {
    const git = (...args) => execFileSync("git", args, { cwd: root, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    const filler = "x".repeat(70 * 1024 * 1024);
    await writeFile(path.join(root, "big.dat"), `${filler} add_marker end\n`);
    git("add", "--", ".");
    const search = await findFlowEntryPoints(root, "marker");
    assert.equal(search.incomplete, true, JSON.stringify(search));
    assert.deepEqual(search.candidates, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed flow grep outside a repository marks the search incomplete instead of throwing", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-flow-norepo-"));
  try {
    await writeFile(path.join(root, "app.py"), "def persist_job(job_id):\n    return job_id\n");
    const search = await findFlowEntryPoints(root, "persist the job flow");
    assert.equal(search.incomplete, true, JSON.stringify(search));
    assert.deepEqual(search.candidates, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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

test("source entry points outrank prose hits for the candidate slots", () => {
  const output = [
    ...Array.from({ length: 31 }, (_, index) => `README.md:${index + 1}:persist note`),
    "src/main.py:7:def persist_note():",
  ].join("\n");
  const found = flowEntryPoints("trace the persist flow", output);
  assert.equal(found.length, MAX_FLOW_ENTRY_POINTS);
  assert.deepEqual(found[0], "src/main.py:7");
  assert.ok(found.slice(1).every((entry) => entry.startsWith("README.md:")), JSON.stringify(found));
});

test("a prose-heavy README does not displace the source entry point in a real repository", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-flow-prose-"));
  try {
    const checkout = path.join(root, "checkout");
    await mkdir(path.join(checkout, "src"), { recursive: true });
    await writeFile(path.join(checkout, "src", "jobs.py"), "def persist_job(job_id):\n    return job_id\n");
    const readmeLines = Array.from({ length: 31 }, (_, index) => `We persist documents, step ${index}.`);
    await writeFile(path.join(checkout, "README.md"), `${readmeLines.join("\n")}\n`);
    const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    git("add", "--", ".");
    const { candidates } = await findFlowEntryPoints(checkout, "persist the document flow");
    assert.ok(candidates.includes("src/jobs.py:1"), JSON.stringify(candidates));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a prose-only repository still yields prose candidates and no source entry points", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-flow-proseonly-"));
  try {
    const checkout = path.join(root, "checkout");
    await mkdir(checkout, { recursive: true });
    const readmeLines = Array.from({ length: 31 }, (_, index) => `We persist documents, step ${index}.`);
    await writeFile(path.join(checkout, "README.md"), `${readmeLines.join("\n")}\n`);
    const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
    git("init", "--template=", "-q", "-b", "main");
    git("add", "--", ".");
    const { candidates } = await findFlowEntryPoints(checkout, "persist the document flow");
    assert.ok(candidates.length > 0, JSON.stringify(candidates));
    assert.ok(candidates.length <= MAX_FLOW_ENTRY_POINTS);
    assert.ok(candidates.every((entry) => entry.startsWith("README.md:")), JSON.stringify(candidates));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
    const { candidates, incomplete } = await findFlowEntryPoints(checkout, "trace the persist job flow");
    assert.equal(incomplete, false, JSON.stringify(candidates));
    assert.ok(candidates.includes("src/queue.py:3"), `missing caller src/queue.py:3 in ${JSON.stringify(candidates)}`);
    assert.ok(candidates.includes("src/jobs.py:1"), `missing definition src/jobs.py:1 in ${JSON.stringify(candidates)}`);
    assert.ok(!candidates.some((entry) => entry.startsWith("node_modules/")));
    const absent = await findFlowEntryPoints(checkout, "zzzqqx yyywwv");
    assert.deepEqual(absent.candidates, []);
    assert.equal(absent.incomplete, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
