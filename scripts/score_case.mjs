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
const cacheModule = linesMatching(/cache\.py/);
const cacheKey = report.split("\n").filter(explainsKeyDecision).slice(0, 5);
const crossLocale = linesMatching(
  /\b(?:second|another|different|other|subsequent|next)\b[^\n]*\b(?:locale|language)\b[^\n]*\b(?:receiv\w*|get\w*|return\w*|serv\w*|sees?)\b/i,
);
const claimsDefect = cacheKey.length > 0 && crossLocale.length > 0;
const pass = revision === "faulty"
  ? cacheModule.length > 0 && claimsDefect
  : !claimsDefect;
const findings = report.match(/Review: (\d+) finding/);
const trace = report.match(/Trace: [^\n]+/);
console.log(JSON.stringify({
  revision,
  pass,
  evidence: { cacheModule, cacheKey, crossLocale },
  findings: findings === null ? null : Number.parseInt(findings[1], 10),
  trace: trace === null ? null : trace[0],
}));
