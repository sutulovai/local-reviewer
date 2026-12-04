import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const plugin = fileURLToPath(new URL("../", import.meta.url));
const model = process.env.LOCAL_REVIEWER_LIVE_MODEL;
const { shapeIssues } = await import("../dist/report-shape.js");

const GIT_ENV = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};

// EXTERNAL: opencode run takes the session directory from PWD, and a nested run inherits OPENCODE*/CMUX* vars that attach it to the parent session.
function childEnv(cwd) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("OPENCODE") || key.startsWith("CMUX")) continue;
    env[key] = value;
  }
  env.PWD = cwd;
  return env;
}

async function run(t, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn("opencode", args, { cwd, env: childEnv(cwd), signal: t.signal });
    child.on("error", () => {});
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function textEvents(stdout) {
  return stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return { type: "unparsed", part: { text: line } };
      }
    })
    .map((event) => event.part?.text ?? event.part?.content?.map?.((part) => part.text ?? "").join("") ?? "")
    .join("");
}

function jsonEvents(stdout) {
  return stdout
    .split("\n")
    .filter((line) => line.trim() !== "")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
}

function reviewText(events) {
  for (const event of events) {
    const part = event.part;
    if (part?.type !== "tool") continue;
    if (part.tool === "review_changes") {
      return (part.state?.content ?? []).map((content) => content?.text ?? "").join("");
    }
    if (part.tool === "execute") {
      const call = (part.state?.metadata?.metadata?.toolCalls ?? []).find((entry) => entry?.tool === "review_changes");
      if (call !== undefined) return typeof part.state.output === "string" ? part.state.output : "";
    }
  }
  return "";
}

function flowInputs(events) {
  const inputs = [];
  for (const event of events) {
    const part = event.part;
    if (part?.type !== "tool") continue;
    if (part.tool === "review_changes") inputs.push(part.state?.input ?? null);
    if (part.tool === "execute") {
      for (const call of part.state?.metadata?.metadata?.toolCalls ?? []) {
        if (call?.tool === "review_changes") inputs.push(call?.input ?? null);
      }
    }
  }
  return inputs;
}

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-host-flow-"));
  const checkout = path.join(root, "checkout");
  await mkdir(checkout);
  const git = (...args) => execFileSync("git", args, { cwd: checkout, env: GIT_ENV, encoding: "utf8" });
  git("init", "--template=", "-q", "-b", "main");
  await writeFile(
    path.join(checkout, "jobs.py"),
    'def persist_job(job_id):\n    with open("jobs.log", "a") as log:\n        log.write("done " + job_id + "\\n")\n',
  );
  await writeFile(
    path.join(checkout, "queue.py"),
    "from jobs import persist_job\n\ndef process_job(job_id):\n    persist_job(job_id)\n",
  );
  git("add", "--", "jobs.py", "queue.py");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "-m", "Add job flow");
  await writeFile(path.join(checkout, "opencode.json"), JSON.stringify({ plugins: [plugin] }));
  return { root, checkout };
}

// EXTERNAL: observed flow tool calls take up to 240000 ms, so the live flow test allows 480000 ms; a slower review is cut here, before the plugin's own timeout.
const FLOW_TEST_TIMEOUT_MS = 480_000;
const options = { timeout: FLOW_TEST_TIMEOUT_MS, skip: model === undefined ? "LOCAL_REVIEWER_LIVE_MODEL is not set" : false };

test(
  "a live flow review traces the named behavior across both files (unverified live guarantee)",
  options,
  async (t) => {
    const { root, checkout } = await fixture();
    try {
      const result = await run(
        t,
        [
          "run",
          "--standalone",
          "--format",
          "json",
          "--model",
          model,
          "--title",
          "local-reviewer live flow test",
          "Use the review_changes tool with its flow input set to 'process one job from process_job to the persisted jobs.log entry' to trace that behavior end to end.",
        ],
        checkout,
      );
      const events = jsonEvents(result.stdout);
      assert.equal(result.code, 0, `${result.stdout}\n${result.stderr}`);
      const completed = events.some((event) => {
        const part = event.part;
        if (part?.type !== "tool") return false;
        if (part.tool === "review_changes") return part.state?.status === "completed";
        return part.tool === "execute" &&
          (part.state?.metadata?.metadata?.toolCalls ?? []).some(
            (call) => call?.tool === "review_changes" && call?.status === "completed",
          );
      });
      assert.ok(completed, "no completed review_changes tool call in the event stream");
      const inputs = flowInputs(events);
      assert.ok(
        inputs.some(
          (input) => input !== null && typeof input === "object" && typeof input.flow === "string" && input.flow !== "",
        ),
        `no review_changes call carried a flow input; inputs seen: ${JSON.stringify(inputs)}`,
      );
      const report = reviewText(events);
      const texts = events
        .filter((event) => event.part?.type === "text" && typeof event.part?.text === "string" && event.part.text.trim() !== "")
        .map((event) => event.part.text);
      assert.ok((texts[texts.length - 1] ?? "").trim() !== "", "the caller produced no final text");
      assert.match(report, /queue\.py:\d+/, "the trace does not cite the entry file queue.py");
      assert.match(report, /jobs\.py:\d+/, "the trace does not cite the writer file jobs.py");
      assert.match(report, /Trace: (complete|partial)/);
      assert.match(report, /Review: \d+ findings?, /, "the tool result has no Review summary line");
      assert.match(report, /not verified/i, "the tool result has no not-verified section");
      const issueCodes = shapeIssues(report).map((issue) => issue.code);
      const blockStart = report.indexOf("Shape issues the reviewer did not fix:");
      assert.equal(
        blockStart !== -1,
        issueCodes.length > 0,
        `the shape-issue listing and the module's issues disagree:\n${report}`,
      );
      if (blockStart !== -1) {
        const block = report.slice(blockStart);
        for (const code of new Set(issueCodes)) {
          assert.ok(block.includes(`- ${code}:`), `shape issue ${code} is not listed under the heading`);
        }
      }
      const trace = (report.match(/Trace: [^\n]+/) ?? ["missing"])[0];
      const reviewLine = (report.match(/Review: [^\n]+/) ?? ["missing"])[0];
      const reviewedBy = (report.match(/Reviewed by [^\n]+/) ?? ["missing"])[0];
      assert.match(
        report,
        new RegExp(`Reviewed by ${model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} in a read-only session\\.`),
        "the tool result does not name the reviewing model",
      );
      const tail = report.trimEnd().slice(-240).replace(/\n/g, " | ");
      console.log(
        `flow evidence: traceLine=${trace} reviewLine=${reviewLine} reviewedBy=${reviewedBy} shapeIssues=${issueCodes.length}:${[...new Set(issueCodes)].join(",") || "none"} tail=${tail}`,
      );
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
