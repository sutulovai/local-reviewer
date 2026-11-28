import assert from "node:assert/strict";
import { test } from "node:test";

const { runBatchPool, REVIEW_TOOL_DESCRIPTION } = await import("../dist/index.js");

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

test("runBatchPool runs batches one after another at concurrency 1", async () => {
  const batches = [batch("a"), batch("b"), batch("c")];
  const fake = fakeCtx(`report`);
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, batches, ["p-a", "p-b", "p-c"], {
    LOCAL_REVIEWER_BATCH_CONCURRENCY: "1",
  });
  assert.deepEqual(outcomes, ["report", "report", "report"]);
  assert.equal(fake.peak(), 1);
  assert.equal(fake.tracked().length, 3);
});

test("runBatchPool keeps at most three sessions in flight by default and returns outcomes in batch order", async () => {
  const batches = [batch("a"), batch("b"), batch("c"), batch("d"), batch("e")];
  const fake = fakeCtx(`report`);
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, batches, batches.map(() => "p"));
  assert.deepEqual(outcomes, batches.map(() => "report"));
  assert.equal(fake.peak() <= 3, true);
});

test("a batch result is returned even when the child session cannot be removed", async () => {
  const fake = fakeCtx("report");
  fake.ctx.session.remove = async () => {
    throw new Error("session already gone");
  };
  const outcomes = await runBatchPool(fake.ctx, new Set(), "parent", undefined, [batch("a")], ["p-a"], {});
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0], "report");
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
