import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, utimes, writeFile, mkdir } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";

const execFile = promisify(execFileCallback);
const {
  machinePathLeaks,
  writeRunReport,
  writeRunRecord,
  buildRunRecord,
  collectProvenance,
  instructionFilesAt,
  loadedSet,
  fingerprintCheckout,
  runLeakCheck,
} = await import("../scripts/run_case.mjs");

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

async function initFixtureRepository(root, trackedPath) {
  await execFile("git", ["init", "--template=", "-b", "main"], { cwd: root, env: gitEnv });
  await execFile("git", ["add", "--", trackedPath], { cwd: root, env: gitEnv });
  await execFile(
    "git",
    ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-m", "Base"],
    { cwd: root, env: gitEnv },
  );
  const { stdout } = await execFile("git", ["rev-parse", "HEAD"], { cwd: root, env: gitEnv });
  return stdout.trim();
}

test("machinePathLeaks reports each machine root present in the text", () => {
  assert.deepEqual(machinePathLeaks("clean report citing cache.py:6", ["/Users/x", "/var/folders"]), []);
  assert.deepEqual(
    machinePathLeaks("the checkout ran from /var/folders/ab/cache.py:1", ["/Users/x", "/var/folders"]),
    ["/var/folders"],
  );
});

test("writeRunReport saves the full report under the dated results directory", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-run-case-test-"));
  try {
    const relative = await writeRunReport({
      resultsDirectory: root,
      date: "2026-11-27",
      model: "zai-coding-plan/glm-5.3-flash",
      run: 3,
      revision: "faulty",
      text: "Trace: complete\n\nReview: 1 finding, no shape issues, see \"Not verified\" at the end\n\n## Not verified\n\n- Nothing was executed.",
      machineRoots: [homedir()],
    });
    assert.equal(relative, path.join("2026-11-27-zai-coding-plan-glm-5.3-flash", "run-3-faulty.md"));
    assert.equal(
      await readFile(path.join(root, relative), "utf8"),
      "Trace: complete\n\nReview: 1 finding, no shape issues, see \"Not verified\" at the end\n\n## Not verified\n\n- Nothing was executed.",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("writeRunReport fails and writes nothing when the report names a machine path", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-run-case-test-"));
  try {
    await assert.rejects(
      writeRunReport({
        resultsDirectory: root,
        date: "2026-11-27",
        model: "example/model",
        run: 1,
        revision: "fixed",
        text: `1. cache.py:6 — the key was read from ${homedir()}/fixture/cache.py.`,
        machineRoots: [homedir()],
      }),
      /machine path/,
    );
    assert.deepEqual(await readdir(root), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("collectProvenance records the source revision, dirty count and dist digest", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-provenance-"));
  try {
    await mkdir(path.join(root, "dist"));
    await writeFile(path.join(root, "dist/index.js"), "");
    const expectedRevision = await initFixtureRepository(root, "dist/index.js");
    const expectedDigest = createHash("sha256")
      .update(`index.js\n${EMPTY_SHA256}\n`)
      .digest("hex");
    const clean = await collectProvenance({ repository: root, dist: path.join(root, "dist") });
    assert.equal(clean.sourceRevision, expectedRevision);
    assert.equal(clean.sourceDirtyFiles, 0);
    assert.equal(clean.distSha256, expectedDigest);
    assert.equal(clean.distFileCount, 1);
    await writeFile(path.join(root, "scratch.txt"), "dirty\n");
    const dirty = await collectProvenance({ repository: root, dist: path.join(root, "dist") });
    assert.equal(dirty.sourceRevision, expectedRevision);
    assert.equal(dirty.sourceDirtyFiles, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("collectProvenance records unknown provenance outside a repository and a missing dist directory", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-provenance-"));
  try {
    const provenance = await collectProvenance({
      repository: root,
      dist: path.join(root, "missing-dist"),
    });
    assert.equal(provenance.sourceRevision, "unknown");
    assert.equal(provenance.sourceDirtyFiles, null);
    assert.equal(provenance.distSha256, null);
    assert.equal(provenance.distFileCount, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("instructionFilesAt lists the instruction files present at the checkout root", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-instructions-"));
  try {
    await writeFile(path.join(root, "AGENTS.md"), "rule\n");
    await writeFile(path.join(root, "GEMINI.md"), "rule\n");
    await writeFile(path.join(root, "export.py"), "code\n");
    await mkdir(path.join(root, "CLAUDE.md"));
    assert.deepEqual(await instructionFilesAt(root), ["AGENTS.md", "GEMINI.md"]);
    assert.deepEqual(await instructionFilesAt(path.join(root, "CLAUDE.md")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("loaded sets are equivalent for identical inputs and distinguish different loading", () => {
  const provenance = {
    sourceRevision: "b3a78fd6c111d8cba52365516caf48cd118ee9a2",
    sourceDirtyFiles: 0,
    distSha256: EMPTY_SHA256,
    distFileCount: 1,
  };
  const hostConfig = '{"plugins":["<local path>"]}';
  const faulty = loadedSet({ checkoutInstructionFiles: [], hostConfig, provenance });
  const fixed = loadedSet({ checkoutInstructionFiles: [], hostConfig, provenance });
  assert.deepEqual(fixed, faulty);
  assert.deepEqual(fixed.plugins[0], {
    name: "local-reviewer",
    source: "<local path>",
    revision: provenance.sourceRevision,
    dirtyFiles: 0,
    distSha256: EMPTY_SHA256,
    distFileCount: 1,
  });
  const otherInstructions = loadedSet({
    checkoutInstructionFiles: ["AGENTS.md"],
    hostConfig,
    provenance,
  });
  assert.notDeepEqual(otherInstructions, faulty);
  const dirtyPlugin = loadedSet({
    checkoutInstructionFiles: [],
    hostConfig,
    provenance: { ...provenance, sourceDirtyFiles: 1 },
  });
  assert.notDeepEqual(dirtyPlugin, faulty);
});

test("buildRunRecord carries every field the run record requires", () => {
  const provenance = {
    sourceRevision: "b3a78fd6c111d8cba52365516caf48cd118ee9a2",
    sourceDirtyFiles: 2,
    distSha256: EMPTY_SHA256,
    distFileCount: 1,
  };
  const loaded = loadedSet({ checkoutInstructionFiles: [], hostConfig: "{}", provenance });
  const record = buildRunRecord({
    date: "2026-11-28",
    revision: "faulty",
    run: 3,
    model: "example/model",
    request: "Use the review_changes tool",
    provenance,
    loaded,
    durationMs: 1500,
    exitCode: 0,
    timedOut: false,
    completed: true,
    rawReport: "2026-11-28-example-model/run-3-faulty.md",
    gate: {
      leakCheck: { exitCode: 0, findings: [] },
      checkout: { sha256: EMPTY_SHA256, count: 1 },
    },
  });
  for (const field of [
    "runId",
    "date",
    "revision",
    "run",
    "model",
    "request",
    "sourceRevision",
    "sourceDirtyFiles",
    "distSha256",
    "distFileCount",
    "gate",
    "durationMs",
    "timeoutMs",
    "exitCode",
    "timedOut",
    "completed",
    "loaded",
    "rawReport",
  ]) {
    assert.ok(field in record, `run record is missing ${field}`);
  }
  assert.equal(record.runId, "2026-11-28-faulty-run3-b3a78fd6c111");
  assert.deepEqual(record.loaded, loaded);
  assert.deepEqual(record.gate, {
    leakCheck: { exitCode: 0, findings: [] },
    checkout: { sha256: EMPTY_SHA256, count: 1 },
  });
});

test("buildRunRecord keeps the run identifier unique without a source revision", () => {
  const record = buildRunRecord({
    date: "2026-11-28",
    revision: "fixed",
    run: 1,
    model: "example/model",
    request: "request",
    provenance: { sourceRevision: "unknown", sourceDirtyFiles: null, distSha256: null, distFileCount: null },
    loaded: { instructionFiles: [], plugins: [], hostConfig: "{}" },
    durationMs: 0,
    exitCode: -1,
    timedOut: false,
    completed: false,
    rawReport: null,
  });
  assert.equal(record.runId, "2026-11-28-fixed-run1-unknown");
  assert.equal(record.completed, false);
  assert.equal(record.rawReport, null);
  assert.equal(record.gate, null);
});

test("fingerprintCheckout digests snapshot files in sorted order and ignores .git", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-checkout-fp-"));
  const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
  try {
    await mkdir(path.join(root, ".git"));
    await writeFile(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    const cacheBytes = "class Exports:\n    pass\n";
    const exportBytes = "from cache import Exports\n";
    await writeFile(path.join(root, "cache.py"), cacheBytes);
    await writeFile(path.join(root, "export.py"), exportBytes);
    const expected = createHash("sha256")
      .update(`cache.py\n${sha256Hex(cacheBytes)}\nexport.py\n${sha256Hex(exportBytes)}\n`)
      .digest("hex");
    const fingerprint = await fingerprintCheckout(root);
    assert.deepEqual(fingerprint, { sha256: expected, count: 2 });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("runLeakCheck passes a blind snapshot and flags ground truth names", async () => {
  const clean = await mkdtemp(path.join(tmpdir(), "local-reviewer-gate-clean-"));
  const leaky = await mkdtemp(path.join(tmpdir(), "local-reviewer-gate-leaky-"));
  try {
    await writeFile(path.join(clean, "cache.py"), "key = document\n");
    const passed = await runLeakCheck(clean);
    assert.equal(passed.exitCode, 0);
    assert.deepEqual(passed.findings, []);
    await writeFile(path.join(leaky, "oracle.py"), "answer\n");
    const failed = await runLeakCheck(leaky);
    assert.equal(failed.exitCode, 1);
    assert.ok(failed.findings.some((finding) => finding.includes("oracle.py")));
  } finally {
    await rm(clean, { recursive: true, force: true });
    await rm(leaky, { recursive: true, force: true });
  }
});

test("runLeakCheck flags the case failure marker only when the marker is passed", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-gate-marker-"));
  try {
    await writeFile(path.join(root, "notes.md"), "The oracle prints expected=42 actual=41 on the broken arm.\n");
    const withoutMarker = await runLeakCheck(root);
    assert.equal(withoutMarker.exitCode, 0, withoutMarker.output);
    const withMarker = await runLeakCheck(root, "expected=42");
    assert.notEqual(withMarker.exitCode, 0);
    assert.ok(withMarker.findings.some((finding) => finding.includes("notes.md")), withMarker.output);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("writeRunRecord saves the record and refuses one naming a machine path", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-run-record-"));
  const leakRoot = await mkdtemp(path.join(tmpdir(), "local-reviewer-run-record-"));
  try {
    const provenance = {
      sourceRevision: "b3a78fd6c111d8cba52365516caf48cd118ee9a2",
      sourceDirtyFiles: 0,
      distSha256: EMPTY_SHA256,
      distFileCount: 1,
    };
    const record = buildRunRecord({
      date: "2026-11-28",
      revision: "faulty",
      run: 1,
      model: "example/model",
      request: "Use the review_changes tool",
      provenance,
      loaded: loadedSet({ checkoutInstructionFiles: [], hostConfig: '{"plugins":["<local path>"]}', provenance }),
      durationMs: 900,
      exitCode: 0,
      timedOut: false,
      completed: true,
      rawReport: "2026-11-28-example-model/run-1-faulty.md",
    });
    const relative = await writeRunRecord({
      resultsDirectory: root,
      record,
      machineRoots: [homedir()],
    });
    assert.equal(relative, path.join("2026-11-28-example-model", `${record.runId}.json`));
    assert.deepEqual(JSON.parse(await readFile(path.join(root, relative), "utf8")), record);
    await assert.rejects(
      writeRunRecord({
        resultsDirectory: leakRoot,
        record: { ...record, runId: "leaky", request: `reviewed from ${homedir()}` },
        machineRoots: [homedir()],
      }),
      /machine path/,
    );
    assert.deepEqual(await readdir(leakRoot), []);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(leakRoot, { recursive: true, force: true });
  }
});

test("dist digest changes when a transitive dist module changes while index.js stays identical", async () => {
  const rootA = await mkdtemp(path.join(tmpdir(), "local-reviewer-dist-a-"));
  const rootB = await mkdtemp(path.join(tmpdir(), "local-reviewer-dist-b-"));
  try {
    const index = "export { pick } from \"./review-selection.js\";\n";
    await writeFile(path.join(rootA, "index.js"), index);
    await writeFile(path.join(rootB, "index.js"), index);
    await writeFile(path.join(rootA, "review-selection.js"), "export const pick = 1;\n");
    await writeFile(path.join(rootB, "review-selection.js"), "export const pick = 2;\n");
    const a = await collectProvenance({ repository: rootA, dist: rootA });
    const b = await collectProvenance({ repository: rootB, dist: rootB });
    assert.notEqual(a.distSha256, b.distSha256);
    assert.equal(a.distFileCount, 2);
    assert.equal(b.distFileCount, 2);
  } finally {
    await rm(rootA, { recursive: true, force: true });
    await rm(rootB, { recursive: true, force: true });
  }
});

test("dist digest follows the sorted path and digest concatenation and ignores mtimes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-dist-digest-"));
  const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const indexBytes = "export { pick } from \"./review-selection.js\";\n";
  const utilBytes = "export const tag = \"u\";\n";
  const moduleBytes = "export const pick = 1;\n";
  try {
    await mkdir(path.join(root, "nested"));
    await writeFile(path.join(root, "review-selection.js"), moduleBytes);
    await writeFile(path.join(root, "index.js"), indexBytes);
    await writeFile(path.join(root, "nested", "util.js"), utilBytes);
    const expected = createHash("sha256")
      .update(
        [
          `index.js\n${sha256Hex(indexBytes)}\n`,
          `nested/util.js\n${sha256Hex(utilBytes)}\n`,
          `review-selection.js\n${sha256Hex(moduleBytes)}\n`,
        ].join(""),
      )
      .digest("hex");
    const before = await collectProvenance({ repository: root, dist: root });
    assert.equal(before.distSha256, expected);
    assert.equal(before.distFileCount, 3);
    await utimes(path.join(root, "index.js"), new Date("2020-01-01"), new Date("2020-01-01"));
    const after = await collectProvenance({ repository: root, dist: root });
    assert.equal(after.distSha256, before.distSha256);
    assert.equal(after.distFileCount, 3);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
