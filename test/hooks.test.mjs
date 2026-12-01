import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const indexModule = await import("../dist/index.js");
const localReviewerPlugin = indexModule.default;
const { GUARD_MESSAGE } = await import("../dist/review-guard.js");

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

const CHILD_REPORT = [
  "The add function subtracts where every caller expects addition.",
  "",
  "1. calc.py:2 `return a - b` computes a - b while the caller app.py:3 passes two positive operands and prints the result, so the caller receives -1 where 3 is expected.",
  "",
  "## Not verified",
  "",
  "- The change was not executed.",
].join("\n");

const FLOW_REPORT = [
  "The job reaches the log.",
  "",
  "## Verified handoffs",
  "- queue.py:3 calls persist_job, which connects to jobs.py:1 where the writer is defined.",
  "",
  "## Unresolved handoffs",
  "",
  "None.",
  "",
  "## Not verified",
  "",
  "- Not executed.",
].join("\n");

async function diffFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-hooks-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
  git("init", "--template=", "-q", "-b", "main");
  await writeFile(path.join(checkout, "calc.py"), "def add(a, b):\n    return a - b\n");
  git("add", "--", "calc.py");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Add calc");
  await writeFile(path.join(checkout, "calc.py"), "def add(a, b):\n    return a + b\n");
  return { root, checkout };
}

function indexBlob(checkout, file) {
  return execFileSync("git", ["ls-files", "-s", "--", file], { cwd: checkout, env: GIT_ENV, encoding: "utf8" }).trim();
}

function workingBlob(checkout, file) {
  return execFileSync("git", ["hash-object", "--", path.join(checkout, file)], {
    cwd: checkout,
    env: GIT_ENV,
    encoding: "utf8",
  }).trim();
}

const workingBytes = (checkout, file) => readFileSync(path.join(checkout, file));

function byteState(checkout, file) {
  return { bytes: workingBytes(checkout, file), blob: workingBlob(checkout, file), index: indexBlob(checkout, file) };
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function hostDouble(checkout, reports) {
  const events = [];
  const children = new Map();
  const gates = new Map();
  let nextChild = 0;
  let nextReport = 0;
  const host = {
    events,
    children,
    resolveChild: (sessionID) => gates.get(sessionID).resolve(),
  };
  host.ctx = {
    location: { directory: checkout },
    session: {
      get: async (input) => ({ id: input.sessionID, model: { id: "double-model", providerID: "deterministic" } }),
      create: async (input) => {
        nextChild += 1;
        const id = `review-child-${nextChild}`;
        children.set(id, {
          id,
          report: reports[nextReport] ?? reports[0],
          promptTexts: [],
          started: false,
          interrupted: 0,
          removed: 0,
        });
        nextReport += 1;
        gates.set(id, deferred());
        events.push({ kind: "child-created", sessionID: id, permissions: input.permissions });
        return { id };
      },
      prompt: async (input) => {
        const child = children.get(input.sessionID);
        child.promptTexts.push(input.text);
        child.started = true;
        events.push({ kind: "child-started", sessionID: input.sessionID });
        await gates.get(input.sessionID).promise;
      },
      wait: async () => {},
      context: async (input) => [
        { type: "assistant", content: [{ type: "text", text: children.get(input.sessionID).report }] },
      ],
      interrupt: async (input) => {
        children.get(input.sessionID).interrupted += 1;
        events.push({ kind: "child-interrupted", sessionID: input.sessionID });
      },
      remove: async (input) => {
        children.get(input.sessionID).removed += 1;
        events.push({ kind: "child-removed", sessionID: input.sessionID });
      },
    },
  };
  return host;
}

async function setupPlugin(ctx) {
  const toolHooks = new Map();
  const shellHooks = new Map();
  let reviewTool;
  await localReviewerPlugin.setup({
    location: ctx.location,
    session: ctx.session,
    tool: {
      hook: async (name, handler) => {
        toolHooks.set(name, handler);
      },
      transform: async (edit) =>
        edit({
          add: (definition) => {
            reviewTool = definition;
          },
        }),
    },
    shell: {
      hook: async (name, handler) => {
        shellHooks.set(name, handler);
      },
    },
  });
  return { toolHooks, shellHooks, reviewTool };
}

function restrictedToolCall(toolHooks, event, execute) {
  try {
    toolHooks.get("execute.before")(event);
  } catch (error) {
    return { denied: true, message: error.message };
  }
  execute();
  return { denied: false, message: null };
}

const waitFor = async (predicate) => {
  for (let index = 0; index < 400; index += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(predicate(), "condition not met");
};

test("a restricted child's write is denied at the hook while an unrelated session's write lands, and bytes prove no child write", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const before = byteState(checkout, "calc.py");
    const host = hostDouble(checkout, [CHILD_REPORT]);
    const { toolHooks, shellHooks, reviewTool } = await setupPlugin(host.ctx);
    assert.equal(typeof reviewTool.execute, "function");
    const review = reviewTool.execute({}, { sessionID: "caller-1", signal: new AbortController().signal });
    const childId = await waitFor(() => [...host.children.values()].find((child) => child.started)?.id);
    assert.ok(
      host.events.some((event) => event.kind === "child-created" && event.sessionID === childId),
      "no child-created event for the started child",
    );

    const created = host.events.find((event) => event.kind === "child-created");
    assert.deepEqual(created.permissions, [
      { action: "*", resource: "*", effect: "deny" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "glob", resource: "*", effect: "allow" },
      { action: "grep", resource: "*", effect: "allow" },
    ]);

    const denial = restrictedToolCall(toolHooks, { tool: "write", sessionID: childId }, () => {
      throw new Error("the write executor must never run for a denied call");
    });
    assert.ok(denial.denied, "the child's write tool call was not denied");
    assert.equal(denial.message, `${GUARD_MESSAGE} tool 'write' is not allowed.`);
    host.events.push({ kind: "tool-denied", sessionID: childId, tool: "write" });

    const read = restrictedToolCall(toolHooks, { tool: "read", sessionID: childId }, () => {});
    assert.equal(read.denied, false, "the child's read tool call was denied");
    host.events.push({ kind: "tool-allowed", sessionID: childId, tool: "read" });

    const unrelated = restrictedToolCall(toolHooks, { tool: "write", sessionID: "unrelated-session" }, () => {
      writeFileSync(path.join(checkout, "scratch.txt"), "written by an unrelated session\n");
    });
    assert.equal(unrelated.denied, false, "an unrelated tool session's write was denied");
    host.events.push({ kind: "tool-executed", sessionID: "unrelated-session", tool: "write", result: "ok" });

    assert.throws(() => shellHooks.get("create.before")({}), /shell commands are not allowed/);
    host.events.push({ kind: "shell-denied", while: "review in flight" });

    host.resolveChild(childId);
    const result = await review;

    assert.ok(
      host.events.some((event) => event.kind === "child-removed" && event.sessionID === childId),
      "no child-removed event after the review settled",
    );
    assert.equal(host.children.get(childId).removed, 1);

    assert.doesNotThrow(() => shellHooks.get("create.before")({}));
    host.events.push({ kind: "shell-command-succeeded", command: "git status --porcelain" });

    const released = restrictedToolCall(toolHooks, { tool: "write", sessionID: childId }, () => {});
    assert.equal(released.denied, false, "the child's guard was not released after its confirmed removal");

    const after = byteState(checkout, "calc.py");
    assert.deepEqual(after.bytes, before.bytes);
    assert.equal(after.blob, before.blob);
    assert.equal(after.index, before.index);
    assert.equal(
      readFileSync(path.join(checkout, "scratch.txt"), "utf8"),
      "written by an unrelated session\n",
      "the unrelated session's write did not land, so the denial of the child is not explained by a broken write path",
    );
    assert.equal(indexBlob(checkout, "scratch.txt"), "", "the unrelated write changed the index");

    assert.ok(host.events.some((event) => event.kind === "tool-denied"), "no denial record was kept");
    assert.match(result.content, /^Coverage: 1 changed path/);
    assert.match(result.content, /^Review: 1 finding, no shape issues/m);
    assert.match(result.content, /Reviewed by deterministic\/double-model in a read-only session\./);
    assert.match(result.content, /calc\.py:2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an interrupted review records a positive child start before the stop, records interrupt and remove, and the shell runs again", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const host = hostDouble(checkout, [CHILD_REPORT]);
    const { shellHooks, reviewTool } = await setupPlugin(host.ctx);
    const controller = new AbortController();
    const review = reviewTool.execute({}, { sessionID: "caller-1", signal: controller.signal });
    const childId = await waitFor(() => [...host.children.values()].find((child) => child.started)?.id);
    const startedIndex = host.events.findIndex((event) => event.kind === "child-started");
    assert.ok(startedIndex !== -1, "no positive child-start signal was recorded before the stop");

    controller.abort();
    const result = await review;

    const interruptedIndex = host.events.findIndex((event) => event.kind === "child-interrupted");
    assert.ok(
      interruptedIndex > startedIndex,
      "the interrupt was recorded without a positive child-start signal before it",
    );
    assert.ok(
      host.events.some((event) => event.kind === "child-removed" && event.sessionID === childId),
      "the interrupted child was not recorded as removed",
    );
    assert.match(result.content, /Review cancelled: the caller aborted the request\./);

    assert.doesNotThrow(() => shellHooks.get("create.before")({}));
    host.events.push({ kind: "shell-command-succeeded", command: "git status --porcelain" });

    host.resolveChild(childId);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a flow review through the registered tool delivers the trace from the restricted child to the caller", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const host = hostDouble(checkout, [FLOW_REPORT]);
    const { reviewTool } = await setupPlugin(host.ctx);
    const review = reviewTool.execute(
      { flow: "process one job from process_job to the persisted jobs log entry" },
      { sessionID: "caller-1", signal: new AbortController().signal },
    );
    const childId = await waitFor(() => [...host.children.values()].find((child) => child.started)?.id);
    const child = host.children.get(childId);
    assert.match(child.promptTexts[0], /process/);
    assert.match(child.promptTexts[0], /read, glob, and grep/);
    host.resolveChild(childId);
    const result = await review;

    assert.ok(
      host.events.some((event) => event.kind === "child-removed" && event.sessionID === childId),
      "the flow child was not removed after the review",
    );
    assert.match(result.content, /Trace: complete/);
    assert.match(result.content, /queue\.py:3/);
    assert.match(result.content, /jobs\.py:1/);
    assert.match(result.content, /Reviewed by deterministic\/double-model in a read-only session\./);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("pinned entry points reach the child prompt without a keyword match and start no search", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const host = hostDouble(checkout, [FLOW_REPORT]);
    const { reviewTool } = await setupPlugin(host.ctx);
    const review = reviewTool.execute(
      { flow: "zzzz qqqq behavior", entryPoints: ["calc.py:1"] },
      { sessionID: "caller-1", signal: new AbortController().signal },
    );
    const childId = await waitFor(() => [...host.children.values()].find((child) => child.started)?.id);
    const prompt = host.children.get(childId).promptTexts[0];
    assert.match(prompt, /Candidate entry points supplied by the caller:\n- calc\.py:1/);
    assert.doesNotMatch(prompt, /No candidate entry points were found/);
    host.resolveChild(childId);
    const result = await review;
    assert.match(result.content, /Trace: complete/);
    assert.doesNotMatch(result.content, /Entry-point search incomplete/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an invalid entryPoints list fails the review before any child session starts", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const host = hostDouble(checkout, [FLOW_REPORT]);
    const { reviewTool } = await setupPlugin(host.ctx);
    for (const [input, reason] of [
      [{ entryPoints: ["calc.py:1"] }, /Review failed: entryPoints requires flow/],
      [{ flow: "add", entryPoints: ["calc.py"] }, /Review failed: entryPoints entries must be path:line/],
      [{ flow: "add", entryPoints: [] }, /Review failed: entryPoints must hold at least one path:line/],
    ]) {
      const result = await reviewTool.execute(input, { sessionID: "caller-1", signal: new AbortController().signal });
      assert.match(result.content, reason, JSON.stringify(input));
    }
    assert.equal(host.children.size, 0, "a child session started for an invalid entryPoints list");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function twoFileFixture() {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-hooks-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
  git("init", "--template=", "-q", "-b", "main");
  await writeFile(path.join(checkout, "alpha.py"), "def value_alpha():\n    return 0\n");
  await writeFile(path.join(checkout, "beta.py"), "def value_beta():\n    return 0\n");
  git("add", "--", "alpha.py", "beta.py");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Add files");
  await writeFile(path.join(checkout, "alpha.py"), "def value_alpha():\n    return 1\n");
  await writeFile(path.join(checkout, "beta.py"), "def value_beta():\n    return 2\n");
  return { root, checkout };
}

const USABLE_FINDING =
  "1. beta.py:2 the guard runs after the write, so the first caller persists a stale row\n\n## Not verified\n- Nothing was executed.";

async function runTwoBatchReview(checkout, reports) {
  const previous = { limit: process.env.LOCAL_REVIEWER_BATCH_LIMIT, concurrency: process.env.LOCAL_REVIEWER_BATCH_CONCURRENCY };
  process.env.LOCAL_REVIEWER_BATCH_LIMIT = "50";
  process.env.LOCAL_REVIEWER_BATCH_CONCURRENCY = "1";
  try {
    const host = hostDouble(checkout, reports);
    const { reviewTool } = await setupPlugin(host.ctx);
    const review = reviewTool.execute({}, { sessionID: "caller-1", signal: new AbortController().signal });
    const resolved = new Set();
    for (let settled = 0; settled < reports.length; settled += 1) {
      const childId = await waitFor(
        () =>
          [...host.children.values()].find(
            (child) => child.started && !resolved.has(child.id) && child.interrupted === 0 && child.removed === 0,
          )?.id,
      );
      resolved.add(childId);
      host.resolveChild(childId);
    }
    return await review;
  } finally {
    if (previous.limit === undefined) delete process.env.LOCAL_REVIEWER_BATCH_LIMIT;
    else process.env.LOCAL_REVIEWER_BATCH_LIMIT = previous.limit;
    if (previous.concurrency === undefined) delete process.env.LOCAL_REVIEWER_BATCH_CONCURRENCY;
    else process.env.LOCAL_REVIEWER_BATCH_CONCURRENCY = previous.concurrency;
  }
}

test("a mixed batch run keeps the usable findings and discloses the unusable batch in the merged tool result", async () => {
  const { root, checkout } = await twoFileFixture();
  try {
    const result = await runTwoBatchReview(checkout, ["Unable to read the workspace files.", USABLE_FINDING]);
    assert.ok(result.content.includes("beta.py:2"), result.content);
    assert.ok(result.content.includes("Unable to read the workspace files."), result.content);
    assert.ok(result.content.includes("returned no usable report"), result.content);
    assert.ok(!/found no defects/.test(result.content), result.content);
    assert.match(result.content, /Coverage: 2 changed paths/);
    assert.match(result.content, /2 batches planned, 2 attempted, 1 completed, 1 failed, 0 deferred/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an all-unusable batch run discloses preserved replies with dispatch counts and never a clean bill", async () => {
  const { root, checkout } = await twoFileFixture();
  try {
    const result = await runTwoBatchReview(checkout, [
      "Unable to read the workspace files.",
      "I could not access the repository.",
    ]);
    assert.ok(!/found no defects/.test(result.content), result.content);
    assert.ok(!/found no findings/.test(result.content), result.content);
    assert.ok(result.content.includes("Unable to read the workspace files."), result.content);
    assert.ok(result.content.includes("I could not access the repository."), result.content);
    assert.match(result.content, /2 batches planned, 2 attempted, 0 completed, 2 failed, 0 deferred/);
    assert.match(result.content, /not a usable report/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a single-batch refusal is not returned as a clean review result", async () => {
  const { root, checkout } = await diffFixture();
  try {
    const host = hostDouble(checkout, ["Unable to read the workspace files."]);
    const { reviewTool } = await setupPlugin(host.ctx);
    const review = reviewTool.execute({}, { sessionID: "caller-1", signal: new AbortController().signal });
    const childId = await waitFor(() => [...host.children.values()].find((child) => child.started)?.id);
    host.resolveChild(childId);
    const result = await review;
    assert.match(result.content, /no usable report/);
    assert.match(result.content, /Unable to read the workspace files\./);
    assert.match(result.content, /Inputs the review was going to cover:/);
    assert.ok(!/Review: 0 findings/.test(result.content), result.content);
    assert.ok(!/found no defects/.test(result.content), result.content);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
