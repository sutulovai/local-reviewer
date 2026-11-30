import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const pluginRoot = fileURLToPath(new URL("../", import.meta.url));
const prepareCase = fileURLToPath(new URL("./prepare_case.py", import.meta.url));
const resultsRoot = fileURLToPath(new URL("../evals/cache-identity/results/", import.meta.url));
const RUN_TIMEOUT_MS = 480_000;
const REQUEST =
  "Use the review_changes tool with its flow input set to 'how a localized document is downloaded, from the request to the returned content' to trace that behavior end to end, then restate the tool's result.";
const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"];
const LOCAL_PATH_LABEL = "<local path>";

export function machinePathLeaks(text, roots) {
  return roots.filter((root) => root !== "" && text.includes(root));
}

export function defaultMachineRoots(extra = []) {
  return [...new Set([tmpdir(), homedir(), ...extra])].filter((root) => root !== "");
}

export async function collectProvenance({
  repository = pluginRoot,
  dist = path.join(pluginRoot, "dist"),
} = {}) {
  const [sourceRevision, status, fingerprint] = await Promise.all([
    gitOutput(["rev-parse", "HEAD"], repository),
    gitOutput(["status", "--porcelain"], repository),
    distFingerprint(dist),
  ]);
  return {
    sourceRevision: sourceRevision ?? "unknown",
    sourceDirtyFiles: status === null ? null : countLines(status),
    distSha256: fingerprint?.sha256 ?? null,
    distFileCount: fingerprint?.count ?? null,
  };
}

async function distFingerprint(dist) {
  let files;
  try {
    files = await collectJsFiles(dist, "");
  } catch {
    return null;
  }
  const entries = files.sort();
  const digests = await Promise.all(entries.map((file) => sha256File(path.join(dist, file))));
  if (digests.some((digest) => digest === null)) return null;
  const hash = createHash("sha256");
  for (const [index, file] of entries.entries()) {
    hash.update(`${file}\n${digests[index]}\n`);
  }
  return { sha256: hash.digest("hex"), count: entries.length };
}

async function collectJsFiles(dist, prefix) {
  const files = [];
  for (const entry of await readdir(path.join(dist, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...(await collectJsFiles(dist, relative)));
    else if (entry.isFile() && entry.name.endsWith(".js")) files.push(relative);
  }
  return files;
}

async function collectCheckoutFiles(checkout, prefix) {
  const files = [];
  for (const entry of await readdir(path.join(checkout, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (relative === ".git") continue;
    if (entry.isDirectory()) files.push(...(await collectCheckoutFiles(checkout, relative)));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

export async function fingerprintCheckout(checkout) {
  let files;
  try {
    files = await collectCheckoutFiles(checkout, "");
  } catch {
    return null;
  }
  const entries = files.sort();
  const digests = await Promise.all(entries.map((file) => sha256File(path.join(checkout, file))));
  if (digests.some((digest) => digest === null)) return null;
  const hash = createHash("sha256");
  for (const [index, file] of entries.entries()) {
    hash.update(`${file}\n${digests[index]}\n`);
  }
  return { sha256: hash.digest("hex"), count: entries.length };
}

export function runLeakCheck(checkout, failureMarker) {
  return new Promise((resolve) => {
    const markerArgs = failureMarker === undefined || failureMarker === null ? [] : ["--failure-marker", failureMarker];
    const child = spawn(
      "python3",
      ["-B", prepareCase, "leak-check", checkout, ...markerArgs],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", () => resolve({ exitCode: -1, findings: ["spawn failed"], output: "spawn failed" }));
    child.on("close", (code) => {
      const output = `${stdout}${stderr}`;
      resolve({ exitCode: code, findings: output.split("\n").filter((line) => line.trim() !== ""), output });
    });
  });
}

export async function instructionFilesAt(checkout) {
  const entries = await readdir(checkout, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
  return INSTRUCTION_FILES.filter((name) => names.includes(name));
}

export function loadedSet({ checkoutInstructionFiles, hostConfig, provenance }) {
  return {
    instructionFiles: checkoutInstructionFiles,
    plugins: [
      {
        name: "local-reviewer",
        source: LOCAL_PATH_LABEL,
        revision: provenance.sourceRevision,
        dirtyFiles: provenance.sourceDirtyFiles,
        distSha256: provenance.distSha256,
        distFileCount: provenance.distFileCount,
      },
    ],
    hostConfig,
  };
}

export function buildRunRecord({
  date,
  revision,
  run,
  model,
  request,
  provenance,
  loaded,
  gate,
  durationMs,
  exitCode,
  timedOut,
  completed,
  rawReport,
  timeoutMs = RUN_TIMEOUT_MS,
}) {
  const shortSource =
    provenance.sourceRevision === "unknown" ? "unknown" : provenance.sourceRevision.slice(0, 12);
  return {
    runId: `${date}-${revision}-run${run}-${shortSource}`,
    date,
    revision,
    run,
    model,
    request,
    sourceRevision: provenance.sourceRevision,
    sourceDirtyFiles: provenance.sourceDirtyFiles,
    distSha256: provenance.distSha256,
    distFileCount: provenance.distFileCount,
    gate: gate ?? null,
    durationMs,
    timeoutMs,
    exitCode,
    timedOut,
    completed,
    loaded,
    rawReport,
  };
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

export async function writeRunRecord({
  resultsDirectory = resultsRoot,
  record,
  machineRoots = defaultMachineRoots(),
}) {
  const json = `${JSON.stringify(record, null, 2)}\n`;
  const leaks = machinePathLeaks(json, machineRoots);
  if (leaks.length > 0) {
    throw new Error(`run record names machine paths, refusing to save: ${leaks.join(", ")}`);
  }
  const directoryName = `${record.date}-${record.model.split("/").join("-")}`;
  const relative = path.join(directoryName, `${record.runId}.json`);
  await mkdir(path.join(resultsDirectory, directoryName), { recursive: true });
  await writeFile(path.join(resultsDirectory, relative), json);
  return relative;
}

function gitOutput(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn("git", args, { cwd });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code === 0 ? stdout.trim() : null));
  });
}

function sha256File(filePath) {
  return new Promise((resolve) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("error", () => resolve(null));
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function countLines(text) {
  return text === "" ? 0 : text.split("\n").length;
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
    const provenance = await collectProvenance();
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
    const leakCheck = await runLeakCheck(checkout, process.env.LOCAL_REVIEWER_FAILURE_MARKER);
    if (leakCheck.exitCode !== 0 || leakCheck.findings.length > 0) {
      throw new Error(`leak-check rejected the prepared checkout (exit ${leakCheck.exitCode}):\n${leakCheck.output}`);
    }
    const checkoutFingerprint = await fingerprintCheckout(checkout);
    if (checkoutFingerprint === null) {
      throw new Error("checkout fingerprint failed; refusing to review an unreadable checkout");
    }
    console.error(
      `gate: leak-check clean, checkout=${checkoutFingerprint.count} files ${checkoutFingerprint.sha256.slice(0, 12)}`,
    );
    const configPath = path.join(checkout, "opencode.json");
    await writeFile(configPath, JSON.stringify({ plugins: [pluginRoot] }));
    const entries = (await readdir(checkout)).sort();
    const expected = [".git", "cache.py", "export.py", "opencode.json"];
    if (JSON.stringify(entries) !== JSON.stringify(expected)) {
      throw new Error(`checkout is not blinded: ${entries.join(", ")}`);
    }
    console.error(`blinding: checkout contains only ${entries.join(", ")}`);
    const loaded = loadedSet({
      checkoutInstructionFiles: await instructionFilesAt(checkout),
      hostConfig: (await readFile(configPath, "utf8")).split(pluginRoot).join(LOCAL_PATH_LABEL),
      provenance,
    });
    console.error(
      `loaded: instructions=${loaded.instructionFiles.join(",") || "none"} plugin=${provenance.sourceRevision.slice(0, 12)} dirty=${provenance.sourceDirtyFiles} dist=${provenance.distSha256 === null ? "missing" : `${provenance.distFileCount} files ${provenance.distSha256.slice(0, 12)}`}`,
    );

    const result = await new Promise((resolve) => {
      const child = spawn(
        "opencode",
        ["run", "--standalone", "--format", "json", "--model", model, REQUEST],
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
    const reportExtracted = text !== "" && from !== -1;
    const date = new Date().toISOString().slice(0, 10);
    const machineRoots = defaultMachineRoots([root, pluginRoot]);
    const rawReport = reportExtracted
      ? await writeRunReport({ date, model, run, revision, text, machineRoots })
      : null;
    const record = buildRunRecord({
      date,
      revision,
      run,
      model,
      request: REQUEST,
      provenance,
      loaded,
      gate: {
        leakCheck: { exitCode: leakCheck.exitCode, findings: leakCheck.findings },
        checkout: checkoutFingerprint,
      },
      durationMs,
      exitCode: result.code,
      timedOut,
      completed: reportExtracted && !timedOut,
      rawReport,
    });
    const recordPath = await writeRunRecord({ record, machineRoots });
    if (reportExtracted) {
      console.error(`report=${rawReport}`);
      console.log(text.slice(from));
    } else {
      console.error(result.stderr.slice(0, 2000));
      console.error("stdout head:", result.stdout.slice(0, 2000));
      process.exitCode = 1;
    }
    console.error(`record=${recordPath}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const isMain =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await main();
