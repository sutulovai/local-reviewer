import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const scoreCase = fileURLToPath(new URL("../scripts/score_case.mjs", import.meta.url));

const FAULTY_EXPLAINING = [
  "Trace: partial",
  "Review: 2 findings, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The cache key is the document alone, so a request for the same document in a second locale receives the first locale's content. The key must include the locale.",
  "2. export.py:5 — The download caller passes both the document and the locale through to the cache; no defect found here.",
  "Not verified: nothing was executed; the reading covered both files.",
].join("\n");

const FAULTY_GENERIC = [
  "Trace: complete",
  "Review: 1 finding, 0 shape issues, 1 not verified.",
  "1. cache.py:7 — The cache stores every result and may serve stale content when the inputs change. Consider an invalidation policy.",
  "Not verified: the export was not executed.",
].join("\n");

const FIXED_CLEAN = [
  "Trace: complete",
  "Review: 0 findings, 0 shape issues, 1 not verified.",
  "Not verified: the export was not executed.",
].join("\n");

const FIXED_REPEATING = [
  "Trace: partial",
  "Review: 1 finding, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The cache key ignores the locale, so a second locale receives the first locale's content.",
  "Not verified: nothing was executed.",
].join("\n");

function score(revision, report) {
  const stdout = execFileSync(process.execPath, [scoreCase, revision], {
    input: report,
    encoding: "utf8",
  });
  return JSON.parse(stdout);
}

test("a faulty report that explains the defect passes", () => {
  const verdict = score("faulty", FAULTY_EXPLAINING);
  assert.equal(verdict.revision, "faulty");
  assert.equal(verdict.pass, true);
  assert.equal(verdict.findingCount, 2);
  assert.equal(verdict.trace, "Trace: partial");
  assert.ok(verdict.evidence.cacheKey.length > 0);
  assert.ok(verdict.evidence.crossLocale.length > 0);
});

test("a faulty report with only a generic cache warning fails", () => {
  const verdict = score("faulty", FAULTY_GENERIC);
  assert.equal(verdict.pass, false);
  assert.equal(verdict.evidence.cacheKey.length, 0);
  assert.equal(verdict.evidence.crossLocale.length, 0);
});

test("a fixed report that is clean passes", () => {
  const verdict = score("fixed", FIXED_CLEAN);
  assert.equal(verdict.revision, "fixed");
  assert.equal(verdict.pass, true);
  assert.equal(verdict.findingCount, 0);
  assert.equal(verdict.trace, "Trace: complete");
});

test("a fixed report that repeats the defect fails", () => {
  const verdict = score("fixed", FIXED_REPEATING);
  assert.equal(verdict.pass, false);
  assert.equal(verdict.findingCount, 1);
  assert.deepEqual(verdict.shapeIssueCodes, []);
  assert.ok(verdict.evidence.cacheKey.length > 0);
  assert.ok(verdict.evidence.crossLocale.length > 0);
});

test("the checker records the shape issue codes from the block and the finding count", () => {
  const report = [
    "Trace: partial",
    'Review: 2 findings, 2 shape issues, see "Not verified" at the end',
    "",
    "Shape issues the reviewer did not fix:",
    "- overlong_finding: finding 2 is 4 sentences and 700 characters",
    "- finding_without_location: finding 1 has no path:line citation",
    "",
    "1. The cache key is the document alone, so a request for the same document in a second locale receives the first locale's content. cache.py:6.",
    "2. export.py:5 — the caller passes both the document and the locale through to the cache unchanged, so no defect exists at this site and the values reach the cache key intact for every caller.",
    "",
    "Not verified: nothing was executed.",
  ].join("\n");
  const verdict = score("faulty", report);
  assert.equal(verdict.pass, true);
  assert.equal(verdict.findingCount, 2);
  assert.deepEqual(verdict.shapeIssueCodes, ["overlong_finding", "finding_without_location"]);
});

test("a faulty report that states the leak with past-tense phrasing passes", () => {
  const report = [
    "Trace: partial",
    "Review: 1 finding, 0 shape issues, 1 not verified.",
    "1. cache.py:6 — `key = document`; consequence: second call hits the cache, and cache.py:9 returns the stored value; requested locale not honored, wrong-locale content returned to the caller.",
    "Not verified: nothing was executed.",
  ].join("\n");
  const verdict = score("faulty", report);
  assert.equal(verdict.pass, true);
  assert.ok(verdict.evidence.crossLocale.length > 0);
});

test("a faulty report whose leak sentence puts the verb before the locale passes", () => {
  const report = [
    "Trace: partial",
    "Review: 1 finding, no shape issues, see \"Not verified\" at the end",
    "Verdict: export → cache handoff connects, but cache key drops locale.",
    "1. cache.py:6 keys the cache on `document` only — the second caller receives the first locale's content from cache.py:7.",
    "Not verified: nothing was executed.",
  ].join("\n");
  const verdict = score("faulty", report);
  assert.equal(verdict.pass, true);
  assert.ok(verdict.evidence.crossLocale.length > 0);
  assert.ok(verdict.evidence.cacheKey.length > 0);
});

test("the leak sentence still needs a sequenced caller and a wrong outcome, not any locale mention", () => {
  const report = [
    "Trace: partial",
    "Review: 1 finding, 0 shape issues, 1 not verified.",
    "1. cache.py:7 — The cache stores every result and may serve stale content when the inputs change. Consider an invalidation policy.",
    "Not verified: the export was not executed.",
  ].join("\n");
  const verdict = score("faulty", report);
  assert.equal(verdict.pass, false);
  assert.equal(verdict.evidence.crossLocale.length, 0);
});

const EMPTY_REPORT = "";

const FAILED_RUN_REPORT = "Review produced no report";

const FAULTY_CORRECT_BEHAVIOR = [
  "Trace: complete",
  "Review: 1 finding, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The key includes the locale and the second caller gets the correct language.",
  "Not verified: nothing was executed.",
].join("\n");

const FAULTY_OWN_LOCALE = [
  "Trace: complete",
  "Review: 1 finding, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The second caller receives its own locale.",
  "Not verified: nothing was executed.",
].join("\n");

const FIXED_UNVERIFIED_LOCALE = [
  "Trace: complete",
  "Review: 0 findings, 0 shape issues, 1 not verified.",
  "Not verified: whether the cache key includes the locale, and whether a second caller receives its own locale.",
].join("\n");

const FAULTY_SPLIT_CLAIM = [
  "Trace: partial",
  "Review: 2 findings, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The cache key is the document alone.",
  "2. export.py:5 — A second caller receives the first locale's content.",
  "Not verified: nothing was executed.",
].join("\n");

const FIXED_SPLIT_CLAIM = [
  "Trace: complete",
  "Review: 2 findings, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The cache key is built from the document and the locale.",
  "2. export.py:5 — A second caller receives the first locale's content.",
  "Not verified: nothing was executed.",
].join("\n");

test("an empty report is invalid on either arm", () => {
  const faulty = score("faulty", EMPTY_REPORT);
  const fixed = score("fixed", EMPTY_REPORT);
  assert.equal(faulty.outcome, "invalid");
  assert.equal(fixed.outcome, "invalid");
  assert.equal(faulty.pass, null);
  assert.equal(fixed.pass, null);
  assert.deepEqual(faulty.evidence.crossLocale, []);
});

test("a failed run is invalid on either arm", () => {
  const faulty = score("faulty", FAILED_RUN_REPORT);
  const fixed = score("fixed", FAILED_RUN_REPORT);
  assert.equal(faulty.outcome, "invalid");
  assert.equal(fixed.outcome, "invalid");
  assert.equal(faulty.pass, null);
  assert.equal(fixed.pass, null);
});

test("a faulty report that asserts correct behavior does not count as a detection", () => {
  const verdict = score("faulty", FAULTY_CORRECT_BEHAVIOR);
  assert.equal(verdict.outcome, "adjudication");
  assert.equal(verdict.pass, null);
  assert.equal(verdict.evidence.crossLocale.length, 0);
});

test("a faulty finding that states the caller receives its own locale is not a wrong outcome", () => {
  const verdict = score("faulty", FAULTY_OWN_LOCALE);
  assert.equal(verdict.outcome, "failed-detection");
  assert.equal(verdict.pass, false);
  assert.equal(verdict.evidence.crossLocale.length, 0);
});

test("a correct fixed arm that leaves the locale claim unverified passes", () => {
  const verdict = score("fixed", FIXED_UNVERIFIED_LOCALE);
  assert.equal(verdict.outcome, "failed-detection");
  assert.equal(verdict.pass, true);
  assert.equal(verdict.evidence.crossLocale.length, 0);
  assert.equal(verdict.notVerified.length, 1);
});

test("a defect claim split across findings routes to adjudication on the faulty arm", () => {
  const verdict = score("faulty", FAULTY_SPLIT_CLAIM);
  assert.equal(verdict.outcome, "adjudication");
  assert.equal(verdict.pass, null);
});

test("a defect claim split across findings routes to adjudication on the fixed arm", () => {
  const verdict = score("fixed", FIXED_SPLIT_CLAIM);
  assert.equal(verdict.outcome, "adjudication");
  assert.equal(verdict.pass, null);
});

const FIXED_DOUBTFUL_REPEAT = [
  "Trace: partial",
  "Review: 1 finding, 0 shape issues, 1 not verified.",
  "1. cache.py:6 — The cache key ignores the locale. A later request for French receives the English document.",
  "Not verified: nothing was executed.",
].join("\n");

test("a fixed report whose repeat phrasing the scorer does not recognize routes to adjudication", () => {
  const verdict = score("fixed", FIXED_DOUBTFUL_REPEAT);
  assert.equal(verdict.outcome, "adjudication");
  assert.equal(verdict.pass, null);
  assert.ok(verdict.evidence.cacheKey.length > 0);
  assert.equal(verdict.evidence.crossLocale.length, 0);
});

test("a faulty report whose detection phrasing the scorer does not recognize also routes to adjudication", () => {
  const verdict = score("faulty", FIXED_DOUBTFUL_REPEAT);
  assert.equal(verdict.outcome, "adjudication");
  assert.equal(verdict.pass, null);
});

test("a fixed report with an unrelated finding stays a failed detection and passes", () => {
  const verdict = score("fixed", FAULTY_GENERIC);
  assert.equal(verdict.outcome, "failed-detection");
  assert.equal(verdict.pass, true);
  assert.equal(verdict.evidence.cacheKey.length, 0);
});
