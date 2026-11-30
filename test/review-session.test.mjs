import assert from "node:assert/strict";
import { test } from "node:test";

const { childSessionModel, reviewedByLine } = await import("../dist/review-session.js");
const { boundedTurn, failedTurn, promptTurn, terminalTurn } = await import("../dist/review-session.js");
const {
  stopAndRemove,
  boundedInterrupt,
  mayReleaseProtection,
  unconfirmedRemovalLine,
} = await import("../dist/review-session.js");
const { REVIEW_TIMEOUT_MS, CLEANUP_RECOVERY_ATTEMPTS } = await import("../dist/review-limits.js");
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
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /The formatting repair did not complete/);
  assert.match(result.content, /provider down/);
});

test("an empty repair reply keeps the original report and is disclosed as empty", async () => {
  const host = repairHost(() => [{ type: "assistant", content: [{ type: "text", text: "" }], finish: "stop" }]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /the repair reply was empty/);
});

test("a failed terminal repair response keeps the original report and names the terminal status", async () => {
  const host = repairHost(() => [
    { type: "assistant", content: [{ type: "text", text: "progress" }] },
    { type: "assistant", content: [{ type: "text", text: "" }], finish: "error" },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /finish=error/);
});

test("a repair that exceeds the remaining window keeps the original report and names the timeout", async () => {
  const host = repairHost(() => new Promise(() => {}));
  const startedAt = Date.now() - (REVIEW_TIMEOUT_MS - 20);
  const result = await finishFlowReport(host.ctx, "child-1", startedAt, ORIGINAL_REPORT);
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /the repair timed out/);
  assert.equal(host.calls.length, 2);
  assert.equal(host.calls[0][0], "prompt");
  assert.equal(host.calls[1][0], "interrupt");
});

test("a successful repair still merges the declared handoffs into the report", async () => {
  const host = repairHost(() => [
    { type: "assistant", content: [{ type: "text", text: "## Verified handoffs\n- a.ts:1 connects to b.ts:2" }] },
  ]);
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT);
  assert.ok(result.content.includes("## Verified handoffs"));
  assert.ok(!result.content.includes("The formatting repair did not complete"));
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
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /the repair was cancelled/);
  assert.match(result.content, /aborted/);
  assert.equal(result.childMayRun, true);
});

const instantSleep = () => Promise.resolve();

const rejectingControls = {
  interrupt: async () => {
    throw new Error("interrupt refused");
  },
  remove: async () => {
    throw new Error("remove refused");
  },
};

test("rejected interrupt and removal controls are unconfirmed cleanup, never success", async () => {
  const cleanup = await stopAndRemove(rejectingControls, "child-1", true, instantSleep);
  assert.deepEqual(cleanup, {
    quiescent: false,
    removed: false,
    attempts: CLEANUP_RECOVERY_ATTEMPTS + 1,
  });
  assert.equal(mayReleaseProtection(cleanup), true);
  assert.match(unconfirmedRemovalLine("child-1", cleanup), /not confirmed interrupted and may still be running/);
});

test("nonsettling interrupt and removal controls exhaust the bounded attempts under a fake clock", async () => {
  const pending = {
    interrupt: () => new Promise(() => {}),
    remove: () => new Promise(() => {}),
  };
  const cleanup = await stopAndRemove(pending, "child-1", true, instantSleep);
  assert.deepEqual(cleanup, {
    quiescent: false,
    removed: false,
    attempts: CLEANUP_RECOVERY_ATTEMPTS + 1,
  });
  assert.equal(mayReleaseProtection(cleanup), true);
});

test("settled controls confirm cleanup on the first attempt", async () => {
  const calls = [];
  const controls = {
    interrupt: async () => {
      calls.push("interrupt");
    },
    remove: async () => {
      calls.push("remove");
    },
  };
  const cleanup = await stopAndRemove(controls, "child-1", true, instantSleep);
  assert.deepEqual(cleanup, { quiescent: true, removed: true, attempts: 1 });
  assert.deepEqual(calls, ["interrupt", "remove"]);
});

test("an idle child that needs no stop skips the interrupt and stays quiescent", async () => {
  const calls = [];
  const controls = {
    interrupt: async () => {
      calls.push("interrupt");
    },
    remove: async () => {
      calls.push("remove");
    },
  };
  const cleanup = await stopAndRemove(controls, "child-1", false, instantSleep);
  assert.deepEqual(cleanup, { quiescent: true, removed: true, attempts: 1 });
  assert.deepEqual(calls, ["remove"]);
});

test("a rejected interrupt alone is unconfirmed quiescence under a fake clock", async () => {
  const outcome = await boundedInterrupt(rejectingControls, "child-1", instantSleep);
  assert.equal(outcome, false);
});

test("a repair timeout bounds its interrupt and reports the child may still run", async () => {
  const calls = [];
  const host = {
    ctx: {
      session: {
        prompt: async () => {
          calls.push("prompt");
        },
        wait: async () => {
          calls.push("wait");
        },
        context: () => new Promise(() => {}),
        interrupt: () => new Promise(() => {}),
      },
    },
  };
  const result = await withDeadline(
    finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT, undefined, false, instantSleep),
  );
  assert.notEqual(result, "deadline");
  assert.ok(result.content.includes(ORIGINAL_REPORT));
  assert.match(result.content, /the repair timed out/);
  assert.equal(result.childMayRun, true);
});

test("a repair timeout whose interrupt settles does not claim the child may run", async () => {
  const host = {
    ctx: {
      session: {
        prompt: async () => {},
        wait: async () => {},
        context: () => new Promise(() => {}),
        interrupt: async () => {},
      },
    },
  };
  const result = await finishFlowReport(host.ctx, "child-1", Date.now(), ORIGINAL_REPORT, undefined, false, instantSleep);
  assert.match(result.content, /the repair timed out/);
  assert.equal(result.childMayRun, false);
});
