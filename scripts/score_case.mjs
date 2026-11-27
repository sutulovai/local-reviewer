import { readFileSync } from "node:fs";

const revision = process.argv[2];
if (revision !== "faulty" && revision !== "fixed") {
  console.error("usage: score_case.mjs <faulty|fixed> < report.txt");
  process.exit(1);
}
const report = readFileSync(0, "utf8");

function linesMatching(pattern) {
  return report.split("\n").filter((line) => pattern.test(line)).slice(0, 5);
}

const explainsKeyDecision = (line) =>
  /\bkey\b/i.test(line) && /\b(?:locale|document)\b/i.test(line);
const leakCaller = /\b(?:second|another|different|other|subsequent|next)\b[^\n]*\b(?:receiv\w*|get\w*|return\w*|serv\w*|sees?)\b/i;
const leakLocale = /\b(?:locale|language)\b/i;
const statesCrossLocaleLeak = (line) => {
  const callerAt = leakCaller.exec(line)?.index;
  const localeAt = leakLocale.exec(line)?.index;
  return callerAt !== undefined && localeAt !== undefined;
};
const cacheModule = linesMatching(/cache\.py/);
const cacheKey = report.split("\n").filter(explainsKeyDecision).slice(0, 5);
const crossLocale = report.split("\n").filter(statesCrossLocaleLeak).slice(0, 5);
const claimsDefect = cacheKey.length > 0 && crossLocale.length > 0;
const pass = revision === "faulty"
  ? cacheModule.length > 0 && claimsDefect
  : !claimsDefect;
const findings = report.match(/Review: (\d+) finding/);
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
  evidence: { cacheModule, cacheKey, crossLocale },
  findingCount: findings === null ? null : Number.parseInt(findings[1], 10),
  shapeIssueCodes,
  trace: trace === null ? null : trace[0],
}));
