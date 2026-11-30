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

The checker is textual and pattern-based: a defect phrased outside these patterns scores a miss, and the checker cannot judge whether a cited line number is right. Since 2026-11-28 the leak statement and the cache key decision must sit in the same numbered finding: the leak is a sequenced caller with a receive/return verb followed by a locale/language token not qualified by "correct", "own", or "right" (this covers both former token orders, (sequenced caller, locale, receive/return verb) and (sequenced caller, receive/return verb, locale)), and the same finding must also name the key decision (a key/keys word plus a locale/document word). Claims split across findings, empty or failed runs, and cause-stating findings whose wrong-outcome wording the patterns do not recognize are no longer scored as pass or detection failure — see the replay section below. Record raw evidence lines in the results file so a human can re-judge.

A live host test proves delivery and boundary for one run: the tool result reached the caller, the review stayed read-only, the result names the reviewing model, and any shape issue the module still reports is listed under its heading. It is not a quality measurement, and the live tests do not require zero shape issues. Report quality is judged only by the paired case: `scripts/score_case.mjs` records `findingCount` and the `shapeIssueCodes` left in the report for every run, and those counts belong in the results JSON next to the pass verdict.

## Reading a results directory

Each round of paired runs lives in its own dated directory under `results/`, named `<date>-<model-slug>`. The runner writes the complete tool result text of every run to `run-<n>-<revision>.md` in that directory (run 1 and 3 are faulty, 2 and 4 are fixed), and the round's `results.json` references each report by its relative file name. A report file is the full tool result: the `Trace:` verdict line, the `Review:` shape line, any shape-issue block, the findings, the notes section, and the not-verified list. Read the `.md` files to judge findings by content; read `results.json` for the pass verdicts, durations, finding counts, notes counts, and shape-issue codes. The runner refuses to save a report that names an absolute path of the machine it ran on, so a saved report cites only the fixture's relative paths.

A finding count is the number the `Review:` line reports; it counts numbered items outside the excluded sections (`Verified handoffs`, `Unresolved handoffs`, `Notes (not findings)`, `Not verified`). The notes count is the number of numbered items under `## Notes (not findings)` — content the reviewer judged not to be a finding.

## Paired runs (2026-11-27)

Model `zai-coding-plan/glm-5.3-flash`, host `opencode v2.4.1`, plugin commit `646eab21646e48141ccdee10fee4b8c74bee77ae`, 480 s budget, runs sequential: faulty→fixed→faulty→fixed. Both pairs pass: each faulty run explains the cache-key collision (document-only key, second locale receives the first locale's content), neither fixed run repeats the claim. Full record: [results/2026-11-27-zai-coding-plan-glm-5.3-flash.json](results/2026-11-27-zai-coding-plan-glm-5.3-flash.json).

Finding counts per run: 9, 3, 8, 7 on the two-file fixture (nine-line `cache.py` plus five-line `export.py`). The counts vary three-fold between identical-model runs of the same tiny case, and the flow fixture's 5 and 11 findings on a few lines are the same order of magnitude. The count tracks how the reviewer enumerates handoffs and checks — not how many defects exist (this case has exactly one). Finding counts are noise here; they must not be read as a quality signal, and no prompt was tuned this round.

## Paired runs with the wrong-outcome rule (2026-11-27)

Same model and host, plugin at `8a7f62cf` plus the working-tree change that adds a wrong-outcome rule to both prompts (a finding must state behavior wrong for a concrete caller or input; correct-behavior descriptions, hardening ideas, and style remarks go under an unnumbered `## Notes (not findings)` heading), makes the finding count skip the handoff and notes sections, and saves each run's full report next to [results.json](results/2026-11-27-zai-coding-plan-glm-5.3-flash/results.json). Sequential: faulty→fixed→faulty→fixed, reports in [results/](results/2026-11-27-zai-coding-plan-glm-5.3-flash/).

Finding counts per run: 1, 0, 1, 0. Both faulty runs state the seeded defect as their only finding (finding 1, `cache.py:6`, second locale receives the first locale's content); neither fixed run numbers a finding. The content that earlier rounds numbered as findings on correct code — correctness descriptions and hardening ideas — moved to the notes section (2, 2, 2, 3 items per run). One attempt of run 3 was refused by the new machine-path guard: its report cited the absolute plugin path that the fixture's `opencode.json` necessarily carries, so the run failed by design and a retry is recorded instead. Run 4 leaves one shape issue (`no_numbered_findings`) from unnumbered "holds" bullets in a candidate-check section; the checker also gained a second accepted token order for the leak sentence after run 3's correct phrasing scored a miss, revalidated against every known report.

The runner passes the model to the host CLI with `--model`, and since 2026-11-27 the review child inherits the calling session's model, so both arms run on one model without a configuration pin. Earlier runs needed the pin in the checkout's `opencode.json` (`{"model": ...}`) because the child fell back to the host's free models, which ended runs early with `Review produced no report` once the free quota was exhausted (`AI.Error.QuotaExceeded`).

## Scorer correction and replay (2026-11-28)

`scripts/score_case.mjs` records four distinct outcomes instead of a bare pass boolean: `invalid` (empty report, or the host's `Review produced no report` failure text, on either arm), `confirmed-detection`, `failed-detection`, and `adjudication` (a finding states the causal claim but no scorer-recognized wrong outcome — because the claim and the outcome sit in different findings or the outcome's wording falls outside the known patterns — so a human decides whether they connect). `pass` is `true`/`false` only for the two detection outcomes and `null` for `invalid` and `adjudication`; on the fixed arm `confirmed-detection` means the defect claim was repeated. Scoring reads only numbered findings outside the Verified handoffs, Unresolved handoffs, Notes (not findings), and Not verified sections, requires the causal claim and the wrong outcome inside one finding, and never fails the fixed arm over an unverified claim in the Not verified section; the section's lines are recorded in the output as `notVerified`.

Replay of the four published reports above under the corrected scorer — no verdict changed:

| Report | Revision | Old verdict | New outcome | Why |
|---|---|---|---|---|
| run-1-faulty.md | faulty | pass=true | confirmed-detection, pass=true | finding 1 alone states the document-only key and the second caller receiving the first locale's content; the old scorer also matched the Verdict line, which no longer scores |
| run-2-fixed.md | fixed | pass=true | failed-detection, pass=true | no numbered finding; numbered handoff items and notes are out of scope; the not-verified list is recorded as unresolved |
| run-3-faulty.md | faulty | pass=true | confirmed-detection, pass=true | finding 1 alone states the key decision ("keys the cache on `document` only") and the wrong outcome; the old scorer drew the key decision from the Verdict line |
| run-4-fixed.md | fixed | pass=true | failed-detection, pass=true | no numbered finding; the candidate-check bullets and notes are out of scope; shape issue unchanged |

No published report lands in `adjudication` or `invalid`; the new categories are exercised by unit tests in `test/eval.test.mjs` instead.

