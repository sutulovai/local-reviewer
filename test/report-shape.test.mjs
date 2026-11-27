import assert from "node:assert/strict";
import { test } from "node:test";

const {
  shapeRepairPrompt,
  shapeIssues,
  summaryLine,
  numberedFindings,
  batchReportParts,
  findingCitation,
  MAX_FINDING_SENTENCES,
  MAX_FINDING_LENGTH,
  MIN_FINDING_LENGTH,
  NOT_VERIFIED_HEADING_TEXT,
  NOT_FINDINGS_HEADING_TEXT,
  hasNotVerifiedSection,
  composeShapedReport,
} = await import("../dist/report-shape.js");

const { reviewPrompt } = await import("../dist/review-prompt.js");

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

test("a security finding is exempt from the overlong length cap", () => {
  const build = (category) =>
    [
      "Review: one defect found.",
      "",
      `1. src/auth.ts:12 the ${category} finding: an unauthenticated request to the password reset endpoint reaches the token generator, the reset link is sent to the attacker-controlled address because the locale field is concatenated into the mailbox name without validation, every account whose mailbox name is derived from user input can be reset by anyone, and here is padding to push the text over the character maximum: ${"x".repeat(560)}. Fix: validate the mailbox derivation.`,
      "",
      "## Not verified",
      "",
      "- Nothing else came up.",
    ].join("\n");
  assert.equal(shapeIssues(build("security")).some((issue) => issue.code === "overlong_finding"), false);
  assert.equal(shapeIssues(build("reliability")).some((issue) => issue.code === "overlong_finding"), true);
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

test("shapeRepairPrompt names each issue with its finding number and the fix", () => {
  const prompt = shapeRepairPrompt([
    { code: "overlong_finding", detail: "finding 6 is 4 sentences and 309 characters" },
    { code: "finding_without_location", detail: "finding 3 has no path:line citation" },
  ]);
  assert.match(
    prompt,
    /Finding 6 is 4 sentences and 309 characters; rewrite it in at most 2 sentences and under 600 characters, keeping its path:line and the consequence/,
  );
  assert.match(prompt, /Finding 3 has no path:line citation; add the location/);
  assert.match(prompt, /Do not redo the review/);
  assert.match(prompt, /keeping every finding and every piece of evidence/);
  assert.match(prompt, /Add nothing you have not already established, and drop nothing\./);
});

test("shapeRepairPrompt instructs every issue code", () => {
  const issues = [
    { code: "no_numbered_findings", detail: "the report states findings without numbering them" },
    { code: "numbering_restarts", detail: "finding 2 is numbered 1, expected a single sequence from 1" },
    { code: "no_not_verified_section", detail: "no heading mentions what was not verified" },
    { code: "finding_without_location", detail: "finding 4 has no path:line citation" },
    {
      code: "finding_too_terse",
      detail:
        "finding 5 is 21 characters, under the 40-character minimum for a finding that states its consequence",
    },
    { code: "overlong_finding", detail: "finding 6 is 4 sentences and 309 characters" },
  ];
  const prompt = shapeRepairPrompt(issues);
  for (const issue of issues) {
    const named = `${issue.detail.charAt(0).toUpperCase()}${issue.detail.slice(1)}`;
    assert.ok(prompt.includes(named), `the prompt misses the instruction for ${issue.code}: ${named}`);
  }
});

test("shapeRepairPrompt with no issues returns an empty string", () => {
  assert.equal(shapeRepairPrompt([]), "");
});

test("a numbered finding under the character minimum with only a citation reports finding_too_terse", () => {
  assert.equal(MIN_FINDING_LENGTH, 40);
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 broken.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const issues = shapeIssues(report);
  assert.equal(issues.filter((issue) => issue.code === "finding_too_terse").length, 1);
});

test("a finding exactly at the character minimum is not terse; one below it is", () => {
  const citation = "src/timeout.ts:12";
  const filler = "x".repeat(MIN_FINDING_LENGTH - citation.length - 1);
  const atMinimum = `${citation} ${filler}`;
  assert.equal(atMinimum.length, MIN_FINDING_LENGTH);
  const build = (text) =>
    [
      "Review: one defect found.",
      "",
      `1. ${text}`,
      "",
      "## Not verified",
      "",
      "- Nothing else came up.",
    ].join("\n");
  assert.equal(shapeIssues(build(atMinimum)).some((issue) => issue.code === "finding_too_terse"), false);
  assert.equal(
    shapeIssues(build(atMinimum.slice(0, -1))).some((issue) => issue.code === "finding_too_terse"),
    true,
  );
});

test("a bold not-verified line is recognized as the not-verified section", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "",
    "**Not verified**",
    "",
    "- The stalled-request behavior, because the reviewer cannot execute code.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
  assert.equal(hasNotVerifiedSection(report), true);
});

test("a plain not-verified line ending with a colon is recognized as the not-verified section", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
    "",
    "Not verified:",
    "",
    "- The stalled-request behavior, because the reviewer cannot execute code.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
  assert.equal(hasNotVerifiedSection(report), true);
});

test("a numbered list under a bold not-verified heading does not count as findings", () => {
  const report = [
    "Review: no defects found.",
    "",
    "**Not verified**",
    "",
    "1. src/timeout.ts:12 was not confirmed, because the reviewer cannot execute code.",
    "",
    "## Other",
    "",
    "Nothing here.",
  ].join("\n");
  assert.deepEqual(numberedFindings(report), []);
  assert.deepEqual(shapeIssues(report), []);
});

test("a section under an ATX not-verified heading ends at a later bold heading of another kind", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Not verified",
    "",
    "1. src/timeout.ts:12 was not confirmed, because the reviewer cannot execute code.",
    "",
    "**Findings**",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
  ].join("\n");
  assert.equal(numberedFindings(report).length, 1);
});

test("hasNotVerifiedSection is false when no heading mentions it", () => {
  assert.equal(hasNotVerifiedSection("Review: nothing.\n\n1. src/a.ts:1 something happened here."), false);
});

test("NOT_VERIFIED_HEADING_TEXT is the heading string the prompts use", () => {
  assert.equal(NOT_VERIFIED_HEADING_TEXT, "Not verified");
});

test("composeShapedReport opens with the summary line and appends the not-verified section", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
  ].join("\n");
  const shaped = composeShapedReport(report);
  assert.match(shaped, /^Review: 1 finding, no shape issues, see "Not verified" at the end\n/);
  assert.match(shaped, /## Not verified/);
  assert.match(shaped, /removes the deadline guard/);
  assert.equal(hasNotVerifiedSection(shaped), true);
});

test("composeShapedReport keeps an existing not-verified section", () => {
  const shaped = composeShapedReport(CLEAN_REPORT);
  assert.equal(shaped.includes("## Not verified\n\n## Not verified"), false);
  assert.equal((shaped.match(/## Not verified/g) ?? []).length, 1);
  assert.match(shaped, /^Review: 2 findings, no shape issues/);
});

test("composeShapedReport lists remaining issues below the summary", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/timeout.ts:12 broken.",
    "2. src/retry.ts:3 retries a cancelled request instead of failing it.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const shaped = composeShapedReport(report);
  assert.match(shaped, /^Review: 2 findings, 1 shape issue/);
  assert.match(shaped, /Shape issues the reviewer did not fix:\n- finding_too_terse: /);
  assert.match(shaped, /retries a cancelled request/);
});

test("composeShapedReport omits the issues block when the report is clean", () => {
  assert.equal(composeShapedReport(CLEAN_REPORT).includes("Shape issues the reviewer did not fix:"), false);
});

test("the review prompt asks for the exported not-verified heading and one numbering sequence", () => {
  const prompt = reviewPrompt([], [], []);
  assert.equal(prompt.includes(`## ${NOT_VERIFIED_HEADING_TEXT}`), true);
  assert.equal(prompt.includes("one sequence"), true);
});

test("the review prompt requires a wrong outcome for every finding and routes the rest to the notes heading", () => {
  const prompt = reviewPrompt([], [], []);
  assert.equal(prompt.includes(`## ${NOT_FINDINGS_HEADING_TEXT}`), true);
  assert.equal(prompt.includes("wrong"), true);
  assert.equal(prompt.includes("hardening"), true);
  assert.equal(prompt.includes("style remark"), true);
  assert.equal(prompt.includes("never number"), true);
});

test("NOT_FINDINGS_HEADING_TEXT is the heading string the prompts use", () => {
  assert.equal(NOT_FINDINGS_HEADING_TEXT, "Notes (not findings)");
});

test("numbered items under the notes heading are not counted as findings", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Notes (not findings)",
    "",
    "1. src/cache.py:6 correctly derives the key from both inputs; behavior here is correct for every caller.",
    "2. src/cache.py:7 an eviction policy would harden the cache under memory pressure.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(numberedFindings(report), []);
  assert.deepEqual(shapeIssues(report), []);
});

test("notes items do not break the numbering of real findings", () => {
  const report = [
    "Review: one defect found.",
    "",
    "1. src/cache.py:6 keys the cache by document alone, so a second locale receives the first locale's content.",
    "",
    "## Notes (not findings)",
    "",
    "1. src/cache.py:8 the stored value format is correct as written.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const findings = numberedFindings(report);
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.number, 1);
  assert.equal(shapeIssues(report).some((issue) => issue.code === "numbering_restarts"), false);
});

test("the notes section ends at the next heading, which counts as findings again", () => {
  const report = [
    "Review: one defect found.",
    "",
    "## Notes (not findings)",
    "",
    "1. src/cache.py:6 behavior is correct for every caller.",
    "",
    "## Findings",
    "",
    "1. src/cache.py:6 keys the cache by document alone, so a second locale receives the first locale's content.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.equal(numberedFindings(report).length, 1);
});

test("numbered items under the verified-handoffs heading are not counted as findings", () => {
  const report = [
    "Trace: complete",
    "",
    "## Verified handoffs",
    "",
    "1. src/queue.ts:12 enqueues to src/worker.ts:30, which persists the job.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(numberedFindings(report), []);
  assert.deepEqual(shapeIssues(report), []);
});

test("numbered items under the unresolved-handoffs heading are not counted as findings", () => {
  const report = [
    "Trace: partial",
    "",
    "## Unresolved handoffs",
    "",
    "1. src/api.ts:40 -> consumer unknown: searched src/consumers/** and found nothing.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(numberedFindings(report), []);
  assert.deepEqual(shapeIssues(report), []);
});

test("unnumbered citation lines under an excluded section do not report no_numbered_findings", () => {
  const report = [
    "Trace: complete",
    "",
    "## Verified handoffs",
    "",
    "- src/queue.ts:12 enqueues; src/worker.ts:30 consumes.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(shapeIssues(report), []);
});

const BATCH_REPORT = [
  "The request path loses its deadline guard.",
  "",
  "1. src/timeout.ts:12 removes the deadline guard, so a stalled request never rejects.",
  "   The guard used to reject at src/timeout.ts:12 before the socket opened.",
  "2. src/client.ts:40 passes the raw response to the caller. The caller expects a parsed body.",
  "",
  "trailing prose without a heading",
  "",
  "## Notes (not findings)",
  "",
  "1. src/cache.py:6 correctly derives the key from both inputs; behavior here is correct for every caller.",
  "",
  "## Not verified",
  "",
  "- Did not run the integration test, because the reviewer cannot execute code.",
].join("\n");

test("batchReportParts splits a batch report into verdict, findings, notes, and not-verified lines", () => {
  const parts = batchReportParts(BATCH_REPORT);
  assert.equal(parts.verdict, "The request path loses its deadline guard.");
  assert.deepEqual(
    parts.findings.map((finding) => finding.number),
    [1, 2],
  );
  assert.equal(parts.findings[0]?.text.includes("before the socket opened"), true);
  assert.equal(parts.findings.some((finding) => finding.text.includes("src/cache.py:6")), false);
  assert.deepEqual(parts.notes, ["1. src/cache.py:6 correctly derives the key from both inputs; behavior here is correct for every caller."]);
  assert.deepEqual(parts.notVerified, ["- Did not run the integration test, because the reviewer cannot execute code."]);
  assert.deepEqual(parts.other, ["trailing prose without a heading"]);
});

test("batchReportParts returns an empty verdict when the report has none", () => {
  assert.deepEqual(batchReportParts(""), { verdict: "", findings: [], notes: [], notVerified: [], other: [] });
});

test("findingCitation returns the first path:line citation of a finding", () => {
  assert.equal(findingCitation("see `src/timeout.ts:12` first, then src/other.ts:3"), "src/timeout.ts:12");
  assert.equal(findingCitation("no location here"), null);
});

test("a bold numbered finding under the findings heading counts and loses its bold marker", () => {
  const report = [
    "Review: four defects found.",
    "",
    "## Findings",
    "",
    "**1. `src/Ops.kt:260` — docker failure**",
    "Trigger: docker exits non-zero.",
    "**2. `src/Ops.kt:270` — empty result**",
    "Trigger: no services are listed.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  const findings = numberedFindings(report);
  assert.deepEqual(
    findings.map((finding) => [finding.number, finding.text.split("\n")[0]]),
    [
      [1, "`src/Ops.kt:260` — docker failure"],
      [2, "`src/Ops.kt:270` — empty result"],
    ],
  );
});

test("a numbered list under a section that is not the findings section is not counted", () => {
  const report = [
    "Review: no defects found.",
    "",
    "## Findings",
    "",
    "None.",
    "",
    "## Reference accounting",
    "",
    "1. `src/Ops.kt:12` is called only by the controller.",
    "2. `src/Ops.kt:30` has no caller.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(numberedFindings(report), []);
});

test("findings spread over several findings sections are all counted", () => {
  const report = [
    "Review: two defects found.",
    "",
    "## Batch: src/a",
    "",
    "### Findings",
    "",
    "1. `src/a.ts:1` returns null to its caller.",
    "",
    "### Notes (not findings)",
    "",
    "1. `src/a.ts:2` is correct.",
    "",
    "## Batch: src/b",
    "",
    "### Findings",
    "",
    "2. `src/b.ts:1` drops the retry.",
    "",
    "## Not verified",
    "",
    "- Nothing else came up.",
  ].join("\n");
  assert.deepEqual(
    numberedFindings(report).map((finding) => finding.number),
    [1, 2],
  );
});
