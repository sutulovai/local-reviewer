import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const { machinePathLeaks, writeRunReport } = await import("../scripts/run_case.mjs");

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
