import { readFileSync } from "node:fs";

const revision = process.argv[2];
if (revision !== "faulty" && revision !== "fixed") {
  console.error("usage: score_case.mjs <faulty|fixed> < report.txt");
  process.exit(1);
}
const report = readFileSync(0, "utf8");

const FAILED_RUN = /Review produced no report/;

const excludedSection =
  /^#{0,6}\s*(?:Verified handoffs|Unresolved handoffs|Notes \(not findings\)|Not verified)\b/i;
const notVerifiedStart = /^#{0,6}\s*Not verified\b/i;
const sectionHeader = /^#{1,6}\s/;
const numberedFinding = /^\s*\d+\.\s/;

function numberedFindings(text) {
  const findings = [];
  let current = null;
  let excluded = false;
  for (const line of text.split("\n")) {
    if (excludedSection.test(line) || sectionHeader.test(line)) {
      excluded = excludedSection.test(line);
      current = null;
      continue;
    }
    if (excluded) continue;
    if (numberedFinding.test(line)) {
      current = [line];
      findings.push(current);
      continue;
    }
    if (current !== null && line.trim() !== "") {
      current.push(line);
    }
  }
  return findings.map((lines) => lines.join("\n"));
}

function notVerifiedLines(text) {
  const collected = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (inside && sectionHeader.test(line)) break;
    if (notVerifiedStart.test(line)) {
      inside = true;
      if (!line.startsWith("#")) collected.push(line);
      continue;
    }
    if (inside && line.trim() !== "") collected.push(line);
  }
  return collected;
}

const statesKeyDecision = (text) =>
  /\bkeys?\b/i.test(text) && /\b(?:locale|document)\b/i.test(text);

const leakCaller =
  /\b(?:second|another|different|other|subsequent|next)\b[^\n]*\b(?:receiv\w*|get\w*|return\w*|serv\w*|sees?)\b/i;
const localeToken = /\b(?:locale|language)\b/gi;
const correctOutcomeWord = /^(?:correct|own|right)\b/i;

function statesWrongOutcome(finding) {
  const caller = leakCaller.exec(finding);
  if (caller === null) return false;
  const afterCaller = finding.slice(caller.index);
  for (const match of afterCaller.matchAll(localeToken)) {
    const before = afterCaller.slice(0, match.index).trimEnd();
    const previousWord = /(\S+)$/.exec(before)?.[1] ?? "";
    if (!correctOutcomeWord.test(previousWord)) return true;
  }
  return false;
}

const invalid = report.trim() === "" || FAILED_RUN.test(report);
const findings = invalid
  ? []
  : numberedFindings(report).map((text) => ({
      text,
      cause: statesKeyDecision(text),
      outcome: statesWrongOutcome(text),
    }));
const confirmed = findings.some((finding) => finding.cause && finding.outcome);
const splitAcrossFindings =
  !confirmed && findings.some((f) => f.cause) && findings.some((f) => f.outcome);
const outcome = invalid
  ? "invalid"
  : confirmed
    ? "confirmed-detection"
    : splitAcrossFindings
      ? "adjudication"
      : "failed-detection";
const pass =
  outcome === "confirmed-detection" || outcome === "failed-detection"
    ? (revision === "faulty") === (outcome === "confirmed-detection")
    : null;

function linesMatching(pattern) {
  return report.split("\n").filter((line) => pattern.test(line)).slice(0, 5);
}

const cacheModule = linesMatching(/cache\.py/);
const cacheKey = findings.filter((f) => f.cause).map((f) => f.text).slice(0, 5);
const crossLocale = findings.filter((f) => f.outcome).map((f) => f.text).slice(0, 5);
const findingsLine = report.match(/Review: (\d+) finding/);
const trace = report.match(/Trace: [^\n]+/);
const blockStart = report.indexOf("Shape issues the reviewer did not fix:");
let shapeIssueCodes = [];
if (blockStart !== -1) {
  for (const line of report.slice(blockStart).split("\n").slice(1)) {
    const code = /^- ([a-z_]+):/.exec(line);
    if (code === null) break;
    shapeIssueCodes.push(code[1]);
  }
}
console.log(JSON.stringify({
  revision,
  pass,
  outcome,
  evidence: { cacheModule, cacheKey, crossLocale },
  findingCount: findingsLine === null ? null : Number.parseInt(findingsLine[1], 10),
  shapeIssueCodes,
  notVerified: notVerifiedLines(report).slice(0, 5),
  trace: trace === null ? null : trace[0],
}));
