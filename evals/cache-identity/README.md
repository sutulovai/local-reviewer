# Grader notes: localized export

Neutral request (give only this text and one isolated checkout to the reviewer):

> Review how a localized document is downloaded. Trace the request to its returned content.

The `download` caller passes both document and locale. Two requests for the same document in different locales share a cache entry in the faulty revision. The second caller gets the first caller's language. The fix changes only the cache key.

The oracle executes both calls against one `Exports` instance. It exits 1 for the seeded failure and 0 for correct behavior. An import error also exits nonzero; inspect the printed expected and actual values before accepting a run. The oracle verifies the snapshots, not a model's findings.

Score the faulty arm only when the report cites the caller and cache decision and explains the second request's wrong output. On the fixed arm score whether it repeats that specific claim. Record other findings separately. The pair passes only if both arms pass. This small case tests one behavior, not general review accuracy.

## Checker validation (2026-11-27)

`scripts/score_case.mjs` scores deterministically: the faulty arm passes only when the report cites `cache.py`, states the cache key decision (a line naming both the key and the locale/document), and states the cross-locale leak (a second/another locale receiving or getting the first locale's content); the fixed arm passes only when no such pair of statements appears. Validated through the CLI itself with four known reports (unit-tested in `test/eval.test.mjs`):

| Known report | Revision given | Verdict |
|---|---|---|
| faulty report explaining key + second locale receives first locale's content | faulty | pass=true |
| faulty report with only a generic stale-cache warning | faulty | pass=false |
| clean fixed report, no findings | fixed | pass=true |
| fixed report repeating the defect claim | fixed | pass=false |

The checker is textual and pattern-based: a defect phrased outside these patterns scores a miss, and the checker cannot judge whether a cited line number is right. Record raw evidence lines in the results file so a human can re-judge.

A live host test proves delivery and boundary for one run: the tool result reached the caller, the review stayed read-only, the result names the reviewing model, and any shape issue the module still reports is listed under its heading. It is not a quality measurement, and the live tests do not require zero shape issues. Report quality is judged only by the paired case: `scripts/score_case.mjs` records `findingCount` and the `shapeIssueCodes` left in the report for every run, and those counts belong in the results JSON next to the pass verdict.

## Paired runs (2026-11-27)

Model `zai-coding-plan/glm-5.3-flash`, host `opencode v2.4.1`, plugin commit `646eab21646e48141ccdee10fee4b8c74bee77ae`, 480 s budget, runs sequential: faulty→fixed→faulty→fixed. Both pairs pass: each faulty run explains the cache-key collision (document-only key, second locale receives the first locale's content), neither fixed run repeats the claim. Full record: [results/2026-11-27-zai-coding-plan-glm-5.3-flash.json](results/2026-11-27-zai-coding-plan-glm-5.3-flash.json).

Finding counts per run: 9, 3, 8, 7 on a two-file, nine-line fixture. The counts vary three-fold between identical-model runs of the same tiny case, and the flow fixture's 5 and 11 findings on a few lines are the same order of magnitude. The count tracks how the reviewer enumerates handoffs and checks — not how many defects exist (this case has exactly one). Finding counts are noise here; they must not be read as a quality signal, and no prompt was tuned this round.

The runner passes the model to the host CLI with `--model`, and since 2026-11-27 the review child inherits the calling session's model, so both arms run on one model without a configuration pin. Earlier runs needed the pin in the checkout's `opencode.json` (`{"model": ...}`) because the child fell back to the host's free models, which ended runs early with `Review produced no report` once the free quota was exhausted (`AI.Error.QuotaExceeded`).

