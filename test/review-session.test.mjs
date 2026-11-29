import assert from "node:assert/strict";
import { test } from "node:test";

const { childSessionModel, reviewedByLine } = await import("../dist/review-session.js");
const { boundedTurn, failedTurn, promptTurn, terminalTurn } = await import("../dist/review-session.js");
const { REVIEW_TIMEOUT_MS } = await import("../dist/review-limits.js");
const { finishFlowReport } = await import("../dist/index.js");

test("a session with a model yields that model reference for the child", () => {
  const model = childSessionModel({ model: { id: "glm-5.3-flash", providerID: "zai-coding-plan" } });
  assert.deepEqual(model, { id: "glm-5.3-flash", providerID: "zai-coding-plan" });
});

test("a model variant is carried to the child", () => {
  const model = childSessionModel({ model: { id: "glm-5.3-flash", providerID: "zai-coding-plan", variant: "max" } });
  assert.deepEqual(model, { id: "glm-5.3-flash", providerID: "zai-coding-plan", variant: "max" });
});

test("a session without a model yields undefined so the child uses the host default", () => {
  assert.equal(childSessionModel({}), undefined);
  assert.equal(childSessionModel(undefined), undefined);
});

test("the reviewed-by line names the model that reviewed", () => {
  assert.equal(
    reviewedByLine({ id: "glm-5.3-flash", providerID: "zai-coding-plan" }),
    "Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.",
  );
});

test("without a model the reviewed-by line states the host default was used and is not recorded", () => {
  assert.equal(
    reviewedByLine(undefined),
    "Reviewed by the host default model, which is not recorded, in a read-only session.",
  );
});

const progressThenFailedTerminal = [
  { type: "assistant", content: [{ type: "text", text: "Reading the changed files first." }] },
  { type: "assistant", content: [{ type: "text", text: "" }], finish: "error" },
];

test("a failed terminal response is a failed turn, never the earlier progress text", () => {
  const turn = terminalTurn(progressThenFailedTerminal);
  assert.equal(turn.kind, "failed");
  assert.match(turn.status, /finish=error/);
  assert.equal(turn.text, undefined);
});

test("a failed terminal response that carries text still fails the turn", () => {
  const turn = terminalTurn([
    { type: "assistant", content: [{ type: "text", text: "partial answer before the failure" }], finish: "error" },
  ]);
  assert.equal(turn.kind, "failed");
});

test("a terminal error field fails the turn and names the host error", () => {
  const turn = terminalTurn([
    {
      type: "assistant",
      content: [{ type: "text", text: "" }],
      error: { type: "provider_error", message: "rate limited" },
    },
  ]);
  assert.equal(turn.kind, "failed");
  assert.match(turn.status, /rate limited/);
});

test("an empty terminal text is its own kind, distinct from a failed terminal response", () => {
  const empty = terminalTurn([{ type: "assistant", content: [{ type: "text", text: "  " }], finish: "stop" }]);
  const failed = terminalTurn(progressThenFailedTerminal);
  assert.equal(empty.kind, "empty");
  assert.notEqual(empty.kind, failed.kind);
});

test("the terminal response's text is the report; earlier progress text is never used", () => {
  const turn = terminalTurn([
    { type: "assistant", content: [{ type: "text", text: "Working." }] },
    { type: "assistant", content: [{ type: "text", text: "Report text." }], finish: "stop" },
  ]);
  assert.deepEqual(turn, { kind: "report", text: "Report text." });
});

test("a turn with no assistant message is empty", () => {
  assert.equal(terminalTurn([{ type: "user", content: [{ type: "text", text: "hi" }] }]).kind, "empty");
  assert.equal(terminalTurn([]).kind, "empty");
});

test("a host rejection shape is a failed turn naming the error", () => {
  assert.deepEqual(failedTurn("child session request failed: boom"), {
    kind: "failed",
    status: "child session request failed: boom",
  });
});

function sessionApi(overrides = {}) {
  return {
    prompt: async () => {},
    wait: async () => {},
    context: async () => [{ type: "assistant", content: [{ type: "text", text: "report" }] }],
    ...overrides,
  };
}

test("promptTurn resolves the terminal turn of the requested turn", async () => {
  const turn = await promptTurn(sessionApi(), "child-1", "review this");
  assert.deepEqual(turn, { kind: "report", text: "report" });
});

test("promptTurn turns a host rejection into a failed turn naming the error", async () => {
  const turn = await promptTurn(
    sessionApi({
      prompt: async () => {
        throw new Error("provider down");
      },
    }),
    "child-1",
    "review this",
  );
  assert.deepEqual(turn, { kind: "failed", status: "child session request failed: provider down" });
});

const fastSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const withDeadline = (promise, ms = 2000) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve("deadline"), ms))]);

test("a host rejection inside the window is a failed turn, not a timeout", async () => {
  const outcome = await boundedTurn(Promise.reject(new Error("boom")), 5_000, fastSleep);
  assert.equal(outcome.kind, "turn");
  assert.deepEqual(outcome.turn, { kind: "failed", status: "child session request failed: boom" });
});

test("a report inside the window resolves as the turn", async () => {
  const outcome = await boundedTurn(Promise.resolve({ kind: "report", text: "report" }), 5_000, fastSleep);
  assert.deepEqual(outcome, { kind: "turn", turn: { kind: "report", text: "report" } });
});

test("a timeout is distinct from a rejection", async () => {
  const outcome = await boundedTurn(new Promise(() => {}), 10, fastSleep);
  assert.deepEqual(outcome, { kind: "timeout" });
});

test("a late rejection after the timeout won stays handled, never unhandled", async () => {
  let fail;
  const turn = new Promise((_resolve, reject) => {
    fail = reject;
  });
  const outcome = await boundedTurn(turn, 10, fastSleep);
  assert.deepEqual(outcome, { kind: "timeout" });
  fail(new Error("late boom"));
  await new Promise((resolve) => setTimeout(resolve, 30));
});

test("a late report after the timeout won does not override the timeout", async () => {
  let finish;
  const turn = new Promise((resolve) => {
    finish = resolve;
  });
  const outcome = await boundedTurn(turn, 10, fastSleep);
  assert.deepEqual(outcome, { kind: "timeout" });
  finish({ kind: "report", text: "late report" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(outcome, { kind: "timeout" });
});

const ORIGINAL_REPORT = "Some report that declares no handoff sections.";

function repairHost(turn) {
  const calls = [];
  return {
    ctx: {
      session: {
        prompt: async (input) => {
          calls.push(["prompt", input.text]);
        },
        wait: async () => {},
        context: turn,
        interrupt: async () => {
          calls.push(["interrupt"]);
        },
      },
    },
    calls,
  };
}

test("a rejected repair turn keeps the original report and discloses the failure", async () => {
  const host = repairHost(() => Promise.reject(new Error("provider down")));
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.includes(ORIGINAL_REPORT));
  assert.match(result, /The formatting repair did not complete/);
  assert.match(result, /provider down/);
});

test("an empty repair reply keeps the original report and is disclosed as empty", async () => {
  const host = repairHost(() => [{ type: "assistant", content: [{ type: "text", text: "" }], finish: "stop" }]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.includes(ORIGINAL_REPORT));
  assert.match(result, /the repair reply was empty/);
});

test("a failed terminal repair response keeps the original report and names the terminal status", async () => {
  const host = repairHost(() => [
    { type: "assistant", content: [{ type: "text", text: "progress" }] },
    { type: "assistant", content: [{ type: "text", text: "" }], finish: "error" },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.includes(ORIGINAL_REPORT));
  assert.match(result, /finish=error/);
});

test("a repair that exceeds the remaining window keeps the original report and names the timeout", async () => {
  const host = repairHost(() => new Promise(() => {}));
  const startedAt = Date.now() - (REVIEW_TIMEOUT_MS - 20);
  const result = await finishFlowReport(host.ctx, "child-1", startedAt, ORIGINAL_REPORT);
  assert.ok(result.includes(ORIGINAL_REPORT));
  assert.match(result, /the repair timed out/);
  assert.equal(host.calls.length, 2);
  assert.equal(host.calls[0][0], "prompt");
  assert.equal(host.calls[1][0], "interrupt");
});

test("a successful repair still merges the declared handoffs into the report", async () => {
  const host = repairHost(() => [
    { type: "assistant", content: [{ type: "text", text: "## Verified handoffs\n- a.ts:1 connects to b.ts:2" }] },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.includes("## Verified handoffs"));
  assert.ok(!result.includes("The formatting repair did not complete"));
});

test("an aborted signal cancels the bounded turn as its own kind", async () => {
  const controller = new AbortController();
  const pending = boundedTurn(new Promise(() => {}), 5_000, fastSleep, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, { kind: "cancelled" });
});

test("a turn whose signal is already aborted is cancelled without waiting", async () => {
  const controller = new AbortController();
  controller.abort();
  const outcome = await boundedTurn(new Promise(() => {}), 5_000, fastSleep, controller.signal);
  assert.deepEqual(outcome, { kind: "cancelled" });
});

test("a cancelled repair keeps the original report and discloses the cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const host = repairHost(() => new Promise(() => {}));
  const result = await withDeadline(finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT, controller.signal));
  assert.notEqual(result, "deadline");
  assert.ok(result.includes(ORIGINAL_REPORT));
  assert.match(result, /the repair was cancelled/);
  assert.match(result, /aborted/);
});
