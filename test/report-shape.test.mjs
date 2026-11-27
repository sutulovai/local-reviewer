import assert from "node:assert/strict";
import { test } from "node:test";

const { shapeRepairPrompt, shapeIssues, summaryLine, numberedFindings, MAX_FINDING_SENTENCES, MAX_FINDING_LENGTH } =
  await import("../dist/report-shape.js");

const CLEAN_REPORT = [
  "Review: two defects found in the request path.",
  "",
  "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
  "2. src/client.ts:40 passes the raw response to the caller. The caller expects a parsed body and renders the JSON text.",
  "",
  "## Not verified",
  "",
  "- Did not run the integration test, because the reviewer cannot execute code.",
].join("\n");

test("a shaped report yields no issues", () => {
  assert.deepEqual(shapeIssues(CLEAN_REPORT), []);
});

test("a report with zero findings and a not-verified section is clean", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Not verified",
    "",
    "- src/config.ts:8 fallback behavior was not confirmed, because the reviewer cannot execute code.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
});

test("a report with finding-like lines but no numbering reports no_numbered_findings", () => {
  const report = [
    "Review: one defect found.",
    "",
    "- src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const issues = shapeIssues(report);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "no_numbered_findings");
});

test("a heading containing a citation is not a finding-like line", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Not checked: src/timeout.ts:12",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
});

test("a numbered list inside the not-verified section does not count as findings", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Not verified",
    "",
    "1. src/timeout.ts:12 was not confirmed, because the reviewer cannot execute code.",
    "2. src/retry.ts:3 backoff was not confirmed for the same reason.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
  assert.deepEqual(numberedFindings(report), []);
});

test("a citation inside a code span counts", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. The deadline guard is gone in `src/timeout.ts:12`, so a stalled request never rejects.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
  assert.equal(numberedFindings(report)[0]?.text.includes("`src/timeout.ts:12`"), true);
});

test("a citation on a wrapped continuation line still satisfies the finding", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. The deadline guard is gone, so a stalled request never rejects and no error reaches the caller.",
    "   Removed in src/timeout.ts:12 by the patch.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
});

test("numbering that restarts between groups reports numbering_restarts", () => {
  const report = [
    "Review: three defects found.",
    "",
    "## Input handling",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "2. src/retry.ts:3 retries a cancelled request instead of failing it.",
    "",
    "## Output handling",
    "",
    "1. src/client.ts:40 passes the raw response to the caller, which expects a parsed body.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const issues = shapeIssues(report);
  assert.equal(issues.filter((issue) => issue.code === "numbering_restarts").length, 1);
});

test("numbering that skips a number reports numbering_restarts", () => {
  const report = [
    "Review: two defects found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "3. src/retry.ts:3 retries a cancelled request instead of failing it.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.equal(shapeIssues(report).some((issue) => issue.code === "numbering_restarts"), true);
});

test("a report whose headings never mention not-verified reports no_not_verified_section", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
  ].join("\n");
  const issues = shapeIssues(report);
  assert.equal(issues.some((issue) => issue.code === "no_not_verified_section"), true);
});

test("a not-verified heading is matched case-insensitively", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "",
    "## What Was NOT Verified",
    "",
    "- The stalled-request behavior, because the reviewer cannot execute code.",
  ].join("\n");
  assert.equal(shapeIssues(report).some((issue) => issue.code === "no_not_verified_section"), false);
});

test("a numbered finding without a citation reports finding_without_location", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. The deadline guard is removed, so a stalled request never rejects.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const issues = shapeIssues(report);
  assert.equal(issues.filter((issue) => issue.code === "finding_without_location").length, 1);
});

test("a finding longer than the sentence maximum reports overlong_finding", () => {
  const text = [
    "1. src/timeout.ts:12 removes the deadline guard.",
    "The stalled request never rejects.",
    "The caller waits until its own socket timeout fires.",
    "The user sees a frozen screen instead of an error.",
  ].join(" ");
  const report = `Review: one defect found.\n\n${text}\n\n## Not verified\n\n- Nothing else came up.`;
  const issues = shapeIssues(report);
  assert.equal(issues.filter((issue) => issue.code === "overlong_finding").length, 1);
  assert.equal(MAX_FINDING_SENTENCES, 3);
});

test("a finding over the character maximum reports overlong_finding", () => {
  const padding = "x".repeat(MAX_FINDING_LENGTH);
  const report = [
    "Review: one defect found.",
    "",
    `1. src/timeout.ts:12 removes the deadline guard, and here is padding: ${padding}.`,
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.equal(shapeIssues(report).some((issue) => issue.code === "overlong_finding"), true);
});

test("numberedFindings returns the number and full text of each finding", () => {
  const findings = numberedFindings(CLEAN_REPORT);
  assert.deepEqual(
    findings.map((finding) => finding.number),
    [1, 2],
  );
  assert.equal(findings[0]?.text.includes("src/timeout.ts:12"), true);
  assert.equal(findings[1]?.text.includes("src/client.ts:40"), true);
});

test("summaryLine states findings, shape issues, and the not-verified list", () => {
  assert.equal(
    summaryLine([], 4),
    'Review: 4 findings, no shape issues, see "Not verified" at the end',
  );
  const oneIssue = [{ code: "numbering_restarts", detail: "finding 2 is numbered 1, expected 2" }];
  assert.equal(
    summaryLine(oneIssue, 4),
    'Review: 4 findings, 1 shape issue, see "Not verified" at the end',
  );
  const twoIssues = [
    { code: "numbering_restarts", detail: "finding 2 is numbered 1, expected 2" },
    { code: "no_not_verified_section", detail: "no heading mentions not verified" },
  ];
  assert.equal(
    summaryLine(twoIssues, 4),
    'Review: 4 findings, 2 shape issues, the report has no "Not verified" section',
  );
});

test("shapeRepairPrompt asks for a restated report, not a new review", () => {
  const prompt = shapeRepairPrompt();
  assert.equal(prompt.includes("number"), true);
  assert.equal(prompt.includes("path:line"), true);
  assert.equal(prompt.toLowerCase().includes("not verified"), true);
  assert.equal(prompt.toLowerCase().includes("security"), true);
  assert.equal(prompt.toLowerCase().includes("do not"), true);
});
