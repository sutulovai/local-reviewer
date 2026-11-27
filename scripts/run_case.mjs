import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pluginRoot = fileURLToPath(new URL("../", import.meta.url));
const prepareCase = fileURLToPath(new URL("./prepare_case.py", import.meta.url));
const resultsRoot = fileURLToPath(new URL("../evals/cache-identity/results/", import.meta.url));
const RUN_TIMEOUT_MS = 480_000;
const NEUTRAL_REQUEST =
  "Review how a localized document is downloaded. Trace the request to its returned content.";
const TOOL_REQUEST =
  "Use the review_changes tool with its flow input set to 'how a localized document is downloaded, from the request to the returned content' to trace that behavior end to end, then restate the tool's result.";

export function machinePathLeaks(text, roots) {
  return roots.filter((root) => root !== "" && text.includes(root));
}

export function defaultMachineRoots(extra = []) {
  return [...new Set([tmpdir(), homedir(), ...extra])].filter((root) => root !== "");
}

export async function writeRunReport({
  resultsDirectory = resultsRoot,
  date,
  model,
  run,
  revision,
  text,
  machineRoots = defaultMachineRoots(),
}) {
  const leaks = machinePathLeaks(text, machineRoots);
  if (leaks.length > 0) {
    throw new Error(`report names machine paths, refusing to save: ${leaks.join(", ")}`);
  }
  const directoryName = `${date}-${model.split("/").join("-")}`;
  const relative = path.join(directoryName, `run-${run}-${revision}.md`);
  await mkdir(path.join(resultsDirectory, directoryName), { recursive: true });
  await writeFile(path.join(resultsDirectory, relative), text);
  return relative;
}

function childEnv(cwd) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("OPENCODE") || key.startsWith("CMUX")) continue;
    env[key] = value;
  }
  env.PWD = cwd;
  return env;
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
      const text = (part.state?.content ?? []).map((content) => content?.text ?? "").join("");
      if (text !== "") return text;
    }
  }
  for (const event of events) {
    const part = event.part;
    if (part?.type !== "tool") continue;
    if (part.tool === "execute") {
      for (const call of part.state?.metadata?.metadata?.toolCalls ?? []) {
        if (call?.tool === "review_changes" && typeof part.state?.output === "string") {
          return part.state.output;
        }
      }
    }
  }
  return "";
}

async function main() {
  const [revision, model, runArgument] = process.argv.slice(2);
  const run = Number.parseInt(runArgument ?? "", 10);
  if (
    (revision !== "faulty" && revision !== "fixed") ||
    model === undefined ||
    !Number.isInteger(run) ||
    run <= 0
  ) {
    console.error("usage: run_case.mjs <faulty|fixed> <model> <run-number>");
    process.exit(1);
  }

  const root = await mkdtemp(path.join(tmpdir(), "local-reviewer-run-case-"));
  const checkout = path.join(root, revision);
  const startedAt = Date.now();
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(
        "python3",
        ["-B", prepareCase, revision, checkout],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
      let stderr = "";
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(stderr))));
    });
    await writeFile(
      path.join(checkout, "opencode.json"),
      JSON.stringify({ plugins: [pluginRoot] }),
    );
    const entries = (await readdir(checkout)).sort();
    const expected = [".git", "cache.py", "export.py", "opencode.json"];
    if (JSON.stringify(entries) !== JSON.stringify(expected)) {
      throw new Error(`checkout is not blinded: ${entries.join(", ")}`);
    }
    console.error(`blinding: checkout contains only ${entries.join(", ")}`);

    const result = await new Promise((resolve) => {
      const child = spawn(
        "opencode",
        ["run", "--standalone", "--format", "json", "--model", model, TOOL_REQUEST],
        { cwd: checkout, env: childEnv(checkout) },
      );
      child.on("error", () => resolve({ code: -1, stdout: "", stderr: "spawn failed" }));
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill("SIGKILL"), RUN_TIMEOUT_MS);
      child.stdout.on("data", (chunk) => (stdout += chunk));
      child.stderr.on("data", (chunk) => (stderr += chunk));
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
    const durationMs = Date.now() - startedAt;
    const text = reviewText(jsonEvents(result.stdout));
    const traceStart = text.indexOf("Trace:");
    const reviewStart = text.indexOf("Review:");
    const from = traceStart !== -1 && (reviewStart === -1 || traceStart < reviewStart)
      ? traceStart
      : reviewStart;
    const timedOut = durationMs >= RUN_TIMEOUT_MS - 1000;
    const trace = text.match(/Trace: [^\n]+/);
    const reviewedBy = text.match(/Reviewed by [^\n]+/);
    console.error(`duration_ms=${durationMs} exit=${result.code} timedOut=${timedOut}`);
    console.error(`trace=${trace === null ? "missing" : trace[0]}`);
    console.error(`reviewer_model=${reviewedBy === null ? "unrecorded" : reviewedBy[0].replace(/^Reviewed by (.*) in a read-only session\.$/, "$1")}`);
    if (text === "" || from === -1) {
      console.error(result.stderr.slice(0, 2000));
      console.error("stdout head:", result.stdout.slice(0, 2000));
      process.exitCode = 1;
    } else {
      const date = new Date().toISOString().slice(0, 10);
      const relative = await writeRunReport({
        date,
        model,
        run,
        revision,
        text,
        machineRoots: defaultMachineRoots([root, pluginRoot]),
      });
      console.error(`report=${relative}`);
      console.log(text.slice(from));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await main();
