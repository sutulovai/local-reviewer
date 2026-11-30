import assert from "node:assert/strict";
import { test } from "node:test";

const indexModule = await import("../dist/index.js");
const { runBatchPool, REVIEW_TOOL_DESCRIPTION } = indexModule;
const localReviewerPlugin = indexModule.default;
const { CLEANUP_RECOVERY_ATTEMPTS } = await import("../dist/review-limits.js");

function fakeCtx(text) {
  let live = 0;
  let peak = 0;
  let next = 0;
  const tracked = [];
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  return {
    ctx: {
      session: {
        create: async () => {
          next += 1;
          const id = `child-${next}`;
          live += 1;
          peak = Math.max(peak, live);
          tracked.push(id);
          return { id };
        },
        prompt: async () => {
          await wait(20);
        },
        wait: async () => {},
        context: async () => [{ type: "assistant", content: [{ type: "text", text }] }],
        interrupt: async () => {},
        remove: async () => {
          live -= 1;
        },
      },
    },
    peak: () => peak,
    tracked: () => tracked,
  };
}

const batch = (name) => ({ name, inputs: [], context: [], omitted: new Set() });
const reportOutcome = (text) => ({ report: text });
const USABLE_SUFFIX = "\n\n## Not verified\n\n- nothing was executed.";
const USABLE_REPORT = `No defects found.${USABLE_SUFFIX}`;
const childReport = (sessionID) => `No defects found.\n\n## Not verified\n\n- report for ${sessionID}`;

test("runBatchPool runs batches one after another at concurrency 1", async () => {
  const batches = [batch("a"), batch("b"), batch("c")];
  const fake = fakeCtx(USABLE_REPORT);
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, batches, ["p-a", "p-b", "p-c"], {
    LOCAL_REVIEWER_BATCH_CONCURRENCY: "1",
  });
  assert.deepEqual(outcomes, batches.map(() => reportOutcome(USABLE_REPORT)));
  assert.equal(fake.peak(), 1);
  assert.equal(fake.tracked().length, 3);
});

test("runBatchPool keeps at most three sessions in flight by default and returns outcomes in batch order", async () => {
  const batches = [batch("a"), batch("b"), batch("c"), batch("d"), batch("e")];
  const fake = fakeCtx(USABLE_REPORT);
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, batches, batches.map(() => "p"));
  assert.deepEqual(outcomes, batches.map(() => reportOutcome(USABLE_REPORT)));
  assert.equal(fake.peak() <= 3, true);
});

test("a batch result is returned even when the child session cannot be removed", async () => {
  const fake = fakeCtx(USABLE_REPORT);
  fake.ctx.session.remove = async () => {
    throw new Error("session already gone");
  };
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.equal(outcomes.length, 1);
  assert.deepEqual(outcomes[0].report, USABLE_REPORT);
  assert.match(outcomes[0].unconfirmedRemoval ?? "", /is unconfirmed after 4 bounded removal attempts/);
});

test("a child that returns an empty report is carried as the empty kind", async () => {
  const fake = fakeCtx("");
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.deepEqual(outcomes, [{ report: null, failure: "empty" }]);
});

test("a child session that cannot be created is carried as the setup-error kind with the host's message", async () => {
  const fake = fakeCtx(USABLE_REPORT);
  fake.ctx.session.create = async () => {
    throw new Error("create failed");
  };
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a"), batch("b")], ["p-a", "p-b"], {});
  assert.deepEqual(outcomes, [
    { report: null, failure: "setup-error", failureDetail: "create failed" },
    { report: null, failure: "setup-error", failureDetail: "create failed" },
  ]);
});

test("a session setup rejection next to a successful batch keeps both identities", async () => {
  const fake = fakeCtx(USABLE_REPORT);
  let created = 0;
  fake.ctx.session.create = async () => {
    created += 1;
    if (created === 1) throw new Error("model setup rejected: gpustack/glm-5.3-flash is not available");
    return { id: `child-${created}` };
  };
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a"), batch("b")], ["p-a", "p-b"], {
    LOCAL_REVIEWER_BATCH_CONCURRENCY: "1",
  });
  assert.deepEqual(outcomes, [
    { report: null, failure: "setup-error", failureDetail: "model setup rejected: gpustack/glm-5.3-flash is not available" },
    reportOutcome(USABLE_REPORT),
  ]);
});

test("a batch reply without a usable verdict is a failed batch that preserves the reply", async () => {
  const fake = fakeCtx("Unable to read the workspace files.");
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.deepEqual(outcomes, [
    {
      report: null,
      failure: "unusable",
      failureDetail: "Unable to read the workspace files.",
    },
  ]);
});

test("a usable clean report counts as a completed batch", async () => {
  const fake = fakeCtx(`No defects found.${USABLE_SUFFIX}`);
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.deepEqual(outcomes, [{ report: `No defects found.${USABLE_SUFFIX}` }]);
});

test("a report with numbered findings but no not-verified section still carries its findings", async () => {
  const fake = fakeCtx("1. src/a.ts:9 the guard runs after the write, so the first caller persists a stale row");
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.deepEqual(outcomes, [
    { report: "1. src/a.ts:9 the guard runs after the write, so the first caller persists a stale row" },
  ]);
});

test("progress text followed by a failed terminal response is a failed batch, never a review from progress", async () => {
  const fake = fakeCtx("unused");
  fake.ctx.session.context = async () => [
    { type: "assistant", content: [{ type: "text", text: "Reading the changed files first." }] },
    { type: "assistant", content: [{ type: "text", text: "" }], finish: "error" },
  ];
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].report, null);
  assert.equal(outcomes[0].failure, "failed");
  assert.match(outcomes[0].failureDetail, /finish=error/);
});

test("a failed terminal response that carries text is still not a report", async () => {
  const fake = fakeCtx("unused");
  fake.ctx.session.context = async () => [
    { type: "assistant", content: [{ type: "text", text: "partial answer before the failure" }], finish: "error" },
  ];
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].report, null);
  assert.equal(outcomes[0].failure, "failed");
  assert.match(outcomes[0].failureDetail, /finish=error/);
});

test("a host rejection during the turn keeps the host's failure text as the detail and the child is still removed", async () => {
  const fake = fakeCtx(USABLE_REPORT);
  fake.ctx.session.prompt = async () => {
    throw new Error("provider down");
  };
  const removed = [];
  fake.ctx.session.remove = async (input) => {
    removed.push(input.sessionID);
  };
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.deepEqual(outcomes, [
    { report: null, failure: "failed", failureDetail: "child session request failed: provider down" },
  ]);
  assert.deepEqual(removed, ["child-1"]);
});

test("the tool description tells the caller to relay the batches question to the user", () => {
  assert.match(REVIEW_TOOL_DESCRIPTION, /put the question to the user/);
  assert.match(REVIEW_TOOL_DESCRIPTION, /as the batches input/);
  assert.match(REVIEW_TOOL_DESCRIPTION, /"all"/);
});

test("the tool description tells an unattended session to re-call the tool with all and say why", () => {
  assert.equal((REVIEW_TOOL_DESCRIPTION.match(/When no user can answer/g) ?? []).length, 1);
  assert.ok(
    REVIEW_TOOL_DESCRIPTION.includes(
      'When no user can answer, because the session runs unattended, call this tool again with batches set to "all" and say in your reply that the choice was made for that reason.',
    ),
    REVIEW_TOOL_DESCRIPTION,
  );
});

const macroSleep = (ms) => new Promise((resolve) => setTimeout(resolve, 0));

const gateSleep = (ms) => (ms >= 30_000 ? new Promise(() => {}) : Promise.resolve());

const withDeadline = (promise, ms = 2000) =>
  Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve("deadline"), ms))]);

const waitFor = async (predicate) => {
  for (let index = 0; index < 400; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(predicate(), "condition not met");
};

function deferredChild() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function deferredHost() {
  let next = 0;
  const children = new Map();
  const createCalls = [];
  const createGate = deferredChild();
  const host = {
    children,
    createCalls,
    createGate,
    creating: false,
    ctx: {
      session: {
        create: async () => {
          host.creating = true;
          createCalls.push({});
          await createGate.promise;
          next += 1;
          const id = `child-${next}`;
          children.set(id, { id, prompt: deferredChild(), interrupted: 0, removed: 0, prompts: 0 });
          return { id };
        },
        prompt: async (input) => {
          const child = children.get(input.sessionID);
          child.prompts += 1;
          child.promptTexts = child.promptTexts ?? [];
          child.promptTexts.push(input.text);
          await child.prompt.promise;
        },
        wait: async () => {},
        context: async (input) => [
          { type: "assistant", content: [{ type: "text", text: childReport(input.sessionID) }] },
        ],
        interrupt: async (input) => {
          const child = children.get(input.sessionID);
          child.interrupted += 1;
          child.prompt.resolve();
        },
        remove: async (input) => {
          children.get(input.sessionID).removed += 1;
        },
      },
    },
  };
  return host;
}

function fastHost() {
  let next = 0;
  const children = new Map();
  const createCalls = [];
  const host = {
    children,
    createCalls,
    ctx: {
      session: {
        create: async () => {
          createCalls.push({});
          next += 1;
          const id = `child-${next}`;
          children.set(id, { id, interrupted: 0, removed: 0, promptTexts: [] });
          return { id };
        },
        prompt: async (input) => {
          children.get(input.sessionID).promptTexts.push(input.text);
        },
        wait: async () => {},
        context: async (input) => [
          { type: "assistant", content: [{ type: "text", text: childReport(input.sessionID) }] },
        ],
        interrupt: async (input) => {
          children.get(input.sessionID).interrupted += 1;
        },
        remove: async (input) => {
          children.get(input.sessionID).removed += 1;
        },
      },
    },
  };
  return host;
}

test("aborting one invocation interrupts only that invocation's children while the other completes", async () => {
  const host = deferredHost();
  host.createGate.resolve();
  const guarded = new Set();
  const abortA = new AbortController();
  const abortB = new AbortController();
  const poolA = runBatchPool(
    host.ctx,
    guarded,
    "parent",
    undefined,
    [batch("a1"), batch("a2")],
    ["p-a1", "p-a2"],
    { LOCAL_REVIEWER_BATCH_CONCURRENCY: "1" },
    abortA.signal,
    gateSleep,
  );
  const poolB = runBatchPool(
    host.ctx,
    guarded,
    "parent",
    undefined,
    [batch("b1")],
    ["p-b1"],
    { LOCAL_REVIEWER_BATCH_CONCURRENCY: "1" },
    abortB.signal,
    gateSleep,
  );
  await waitFor(() => host.children.size >= 2);
  abortA.abort();
  host.children.get("child-2").prompt.resolve();
  const outcomesA = await withDeadline(poolA);
  const outcomesB = await withDeadline(poolB);
  assert.notEqual(outcomesA, "deadline");
  assert.notEqual(outcomesB, "deadline");
  assert.deepEqual(
    outcomesA.map((outcome) => outcome.failure),
    ["cancelled", "cancelled"],
  );
  assert.deepEqual(outcomesB.map((outcome) => outcome.report), [childReport("child-2")]);
  const interrupted = [...host.children.values()].filter((child) => child.interrupted > 0);
  assert.equal(interrupted.length, 1);
  assert.equal(interrupted[0].id, "child-1");
  assert.equal(interrupted[0].removed, 1);
  assert.equal(host.children.get("child-2").interrupted, 0);
  assert.equal(host.createCalls.length, 2);
  assert.equal(guarded.size, 0);
});

test("an aborted invocation starts no new batch and cancels its queued batches", async () => {
  const host = deferredHost();
  host.createGate.resolve();
  const controller = new AbortController();
  controller.abort();
  const outcomes = await runBatchPool(
    host.ctx,
    new Set(),
    "parent",
    undefined,
    [batch("a"), batch("b")],
    ["p-a", "p-b"],
    { LOCAL_REVIEWER_BATCH_CONCURRENCY: "1" },
    controller.signal,
    macroSleep,
  );
  assert.deepEqual(outcomes, [
    { report: null, failure: "cancelled", failureDetail: "the caller aborted the review" },
    { report: null, failure: "cancelled", failureDetail: "the caller aborted the review" },
  ]);
  assert.equal(host.createCalls.length, 0);
  assert.equal(host.children.size, 0);
});

test("a removal that never confirms is retried a bounded number of times, surfaced, and does not hold the shell guard", async () => {
  const host = fastHost();
  let removeAttempts = 0;
  host.ctx.session.remove = () => {
    removeAttempts += 1;
    return new Promise(() => {});
  };
  const guarded = new Set();
  const outcomes = await withDeadline(
    runBatchPool(host.ctx, guarded, "parent", undefined, [batch("a")], ["p-a"], {}, undefined, macroSleep),
  );
  assert.notEqual(outcomes, "deadline");
  assert.equal(removeAttempts, 1 + CLEANUP_RECOVERY_ATTEMPTS);
  assert.equal(guarded.size, 0);
  assert.match(outcomes[0].unconfirmedRemoval, /is unconfirmed/);
  assert.match(outcomes[0].unconfirmedRemoval, /Recovery:/);
  assert.equal(outcomes[0].report, childReport("child-1"));
  assert.equal(outcomes[0].failure, undefined);
});

test("an interrupt and a removal that both never confirm release the guard after bounded recovery and say so", async () => {
  const host = fastHost();
  host.ctx.session.prompt = () => new Promise(() => {});
  host.ctx.session.interrupt = () => new Promise(() => {});
  host.ctx.session.remove = () => new Promise(() => {});
  const guarded = new Set();
  const outcomes = await withDeadline(
    runBatchPool(host.ctx, guarded, "parent", undefined, [batch("a")], ["p-a"], {}, undefined, macroSleep),
  );
  assert.notEqual(outcomes, "deadline");
  assert.equal(guarded.size, 0);
  assert.match(outcomes[0].unconfirmedRemoval, /is unconfirmed/);
  assert.match(outcomes[0].unconfirmedRemoval, /not confirmed interrupted/);
  assert.equal(outcomes[0].failure, "timeout");
});

test("a child created after cancellation is bounded, interrupted, removed, and recorded", async () => {
  const host = deferredHost();
  const guarded = new Set();
  const controller = new AbortController();
  const poolPromise = runBatchPool(
    host.ctx,
    guarded,
    "parent",
    undefined,
    [batch("a")],
    ["p-a"],
    {},
    controller.signal,
    gateSleep,
  );
  await waitFor(() => host.creating);
  controller.abort();
  host.createGate.resolve();
  const outcomes = await withDeadline(poolPromise, 5000);
  assert.notEqual(outcomes, "deadline");
  const child = [...host.children.values()][0];
  assert.equal(child.interrupted, 1);
  assert.equal(child.removed, 1);
  assert.equal(child.prompts, 0);
  assert.equal(guarded.size, 0);
  assert.equal(outcomes[0].failure, "cancelled");
  assert.match(outcomes[0].failureDetail, /aborted/);
  assert.match(outcomes[0].failureDetail, /interrupted and removed/);
});

test("setup that never settles is bounded and reported, with no child left guarded", async () => {
  const host = fastHost();
  host.ctx.session.create = () => new Promise(() => {});
  const guarded = new Set();
  const outcomes = await withDeadline(
    runBatchPool(host.ctx, guarded, "parent", undefined, [batch("a")], ["p-a"], {}, undefined, macroSleep),
  );
  assert.notEqual(outcomes, "deadline");
  assert.equal(outcomes[0].failure, "setup-error");
  assert.match(outcomes[0].failureDetail, /did not settle within/);
  assert.equal(guarded.size, 0);
});

test("a review wait that never settles is bounded and the child is still interrupted and removed", async () => {
  const host = fastHost();
  host.ctx.session.prompt = () => new Promise(() => {});
  const guarded = new Set();
  const outcomes = await withDeadline(
    runBatchPool(host.ctx, guarded, "parent", undefined, [batch("a")], ["p-a"], {}, undefined, macroSleep),
  );
  assert.notEqual(outcomes, "deadline");
  assert.equal(outcomes[0].failure, "timeout");
  const child = [...host.children.values()][0];
  assert.equal(child.interrupted, 1);
  assert.equal(child.removed, 1);
  assert.equal(guarded.size, 0);
});

test("the tool carries the host abort signal and stops before any child is created", async () => {
  const host = deferredHost();
  host.createGate.resolve();
  const shellHooks = [];
  let tool;
  await localReviewerPlugin.setup({
    location: { directory: "/unused" },
    session: host.ctx.session,
    tool: {
      hook: async () => {},
      transform: async (edit) => edit({ add: (definition) => { tool = definition; } }),
    },
    shell: { hook: async (name, handler) => shellHooks.push(handler) },
  });
  assert.equal(typeof tool.execute, "function");
  const controller = new AbortController();
  controller.abort();
  const result = await withDeadline(tool.execute({}, { sessionID: "caller-1", signal: controller.signal }));
  assert.notEqual(result, "deadline");
  assert.match(result.content, /Review cancelled/);
  assert.equal(host.createCalls.length, 0);
  assert.equal(host.children.size, 0);
  assert.equal(shellHooks.length, 1);
  await assert.doesNotReject(async () => {
    await shellHooks[0]({});
  });
});
