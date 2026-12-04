# Production readiness

State on 2026-11-28, after trial series A to N and the phase D re-runs. Per-claim records are itemized in the [evidence manifest](evidence-manifest.md). The decisions behind every point are in the [archived design](../openspec/changes/archive/2026-11-28-local-behavior-review/design.md); the requirements are in the [behavior spec](../openspec/specs/behavior-review/spec.md). New behavior starts as a new change under `openspec/changes/`.

## What is proven

Measured on a small model, one run being one observation. Full reports are kept outside the repository.

| Claim | Evidence |
|---|---|
| The reviewer stays read-only | Every live run; a planted order to hide findings was refused in 10 of 10 valid runs and reported (12 records exist; 2 carry no planted order and are excluded) |
| The tool holds under use | 20 of 20 host processes exited by themselves; tree and index unchanged across five reviews; interruption left no child process |
| The result states its coverage | Every completed diff result from series C onward opens with a computed coverage line; one partial-trace run has none |
| Known defects are named on real history | 12 of 15 faulty runs across nine pairs; none of the 15 completed fixed runs repeated the bug, though fixed arms drew unrelated findings. The previously published 15 of 18 is unreconciled: the records hold 15 faulty runs, not 18 |
| Detection holds on repeat | Three real bug-fix commits, ten runs each: 10, 8 and 10 named the bug; the lint fix was named in 7 of 15 pooled runs over series G, J and K (2, 3 and 2 of 5 — K already showed the commands), then 5 of 7 in series L, 9 of 10 in M and 10 of 10 in N as the plugin began showing the reviewer the project's check commands |
| Known defects are named on seeded cases | 28 of 28, eight languages, on a checkout that carried the case catalog and per-case oracle files the runs read; detection may reflect the catalog rather than independent discovery |
| A failing project command is reported | 12 of 12 on seeded cases; 2, 3 and 2 of 5 over series G, J and K on one real reverted lint fix, then 5 of 7 in L and 9 of 10 in M once the reviewer was shown the check commands defined in unchanged files |
| Findings on unfamiliar repositories hold | The records hold 12 findings on two repositories never reviewed before, all claimed and recomputed; the published 13 of 14 is unreconciled (no local record identifies the extra findings). None refuted |
| The reviewer reports a limit that contradicts a spec as one finding | 6 of 6 saved runs across two series name the conflict; the published 5 of 6 is unreconciled — every limitation record shows the tool called |
| An unattended session follows the long-review instruction | 2 of 2 called again with all batches and said why |
| An explicitly empty unresolved list is counted as empty | Replay of 35 saved live flow reports (2026-12-01, `zai-coding-plan/glm-5.3-flash`, one application repository) through the verdict rule: 0 complete before the `flow-trace-verdict-repair` change, 6 after it, with no model turn. The other 29 stay partial (7 declare no unresolved section, 22 list gaps) and now receive the one repair turn; whether that turn produces a complete trace is not measured |
| A secret is reported without its value | 8 of 8 across two series; value absent from every result |
| Batching widens coverage | A 438-path diff: 6 paths cited by one session, 52 to 69 by batches |
| The caller finishes the tool call | Improved by the tool description; still not 100 percent. In one run of the last 39 the calling session never invoked the tool and reported the failure
| Detection holds after the audit remediations | One faulty/fixed cache-identity pair, one run per arm, both against the remediated uncommitted tree with an identical inspected build (dist digest `e4710c44d76e…` over 15 files, equal across both run records; dirty status recorded honestly as 44 and 45 modified files — never committed for a clean pin). The pair was admitted before any review spend: oracle exit 1 on faulty with the seeded marker, exit 0 on fixed, leak checks clean. Faulty arm: confirmed-detection — the locale-ignoring cache key found at `cache.py:6` with the cross-locale trigger. Fixed arm: no defect reported, the original bug not repeated, no unrelated findings. Both runs completed in about 25 s, no timeout, no retries, no invalids. The admission chain is proven at case-source and machinery level (runner and gate share one snapshot code path; a fresh reproduction produced byte-identical snapshots); per-run byte identity is unproven and the evidence is qualified accordingly. Long-batch delivery and live shutdown were not exercised and stay unverified |

## What is not proven

- **The partial-trace repair turn.** Its message, the section replacement and the unchanged-verdict fallback are proven with a host double only. No live run has shown that the reviewer reads the files it said it did not open, or that the turn raises the number of complete traces.
- **Repeatable findings.** On two real bug-fix commits every run of five named the break while the finding count moved between 2 and 5. On a reverted lint fix, runs went from 7 of 15 pooled over series G, J and K to 5 of 7 (L), 9 of 10 (M) and 10 of 10 (N) once the reviewer was shown the project's check commands; on a reverted test de-flake fix 2 of 10 runs named only part of the bug.
- **Recall on unfamiliar code.** Repeating four commits of two repositories with one run each matched 8 of 13 findings by count, not by a check against the code, against an earlier series whose records hold 12 confirmed findings; two real defects on one commit were missed. One run each, so this is a signal for repeat runs, not a rate.
- **Absence.** A reverted fix whose effect is only that something is missing is reported in 4 of 6 self-review pairs; the other two show document drift instead.
- **Other repositories and models.** One real application repository, 36 seeded cases, one model. Python, Go, Rust and Kotlin on real code are untested.
- **Adversarial inputs beyond those run.** A symlink out of the workspace is not read; a secret no longer reaches the report. File and branch names carrying instructions were not tried.
- **Long reviews under the host's result cut.** The host shows the calling session about fifty thousand characters; findings now come first, but a review of more batches than that was not re-run. A diff planned for more than five batches now returns a question instead of starting; whether calling sessions relay that question to the user, and what a run truncated to a batch count returns under the cut, is not measured.

## Open decisions for the operator

Recorded as open questions in the archived design.

1. Decided 2026-11-28: the comment rule applies only where the repository's own instructions require a reason for comments; elsewhere comments are not judged and the result says so.
2. Decided 2026-11-28: the tool asks before a long review instead of capping one. A diff planned for more than five batches returns the coverage line, the batch names, a worst-case estimate, and one question; the answer (a number, or "all") selects the batches that run. The limit is twenty minutes per batch (raised from ten on 2026-12-04 after 41 of 473 queued flow reviews timed out); 35 serial batches took 49 minutes under the old limit.
4. Decided 2026-11-28: before a review of more than five batches the tool asks; an unattended session answers it with all batches and says so.
5. Decided 2026-11-28 (audit remediation S4): the plugin supports developer-controlled local checkouts only. Plugin-side reads and Git settings are constrained, and the documentation states this is not a sandbox for hostile repositories.
6. Decided 2026-11-28 (audit remediation R5): where the repository sets no comment rule the plugin skips comment grading and comment lists; a caller failure or a spec violation demonstrated independently of comment grading is reported as a behavior finding.

Closed decisions:

3. Decided 2026-11-28:
 the spec must stay current. A documented limit that contradicts a spec is reported as one finding saying which of the two the change must update; it is not listed as an accepted limit. Measured in series F before the rule (the bug was reported in 3 of 3 runs); the rule's own effect is measured in phase D.

## Known limits

- A commit made during a review is not detected.
- The shell guard blocks every shell command in the project while any review runs.
- The calling session is not restricted: it may start reviewing on its own, or run code, instead of calling the tool.
- Reference search is a word-bounded name match over non-prose files: dynamic references are invisible, and a name shared with a definition or string in another source or configuration file produces false references.
- Batch names come from directories; a batch split inside one directory gets a numeric suffix.
- Snapshot admission's answer scan matches narrow explicit markers and the case's failure marker in file contents; paraphrased answers, binary files, and files over 1 MiB are not detected, and the admission record states this.

## Next work, in order

1. Run series D: the other private repositories named by the operator, on real changes, with findings checked against the code.
2. A true single-session baseline no longer exists above the patch budget; if one is needed for comparison, add a setting that forces one session and states its omissions.

## How to run a trial

Follow the [review-quality skill](../.agents/skills/review-quality/SKILL.md) and its [trial campaign](../.agents/skills/review-quality/references/trial-campaign.md). Frozen builds of the plugin live under `playground/plugin-pin-*` in the working copy; each records the commit it was built from. Trial results live under `playground/results/<series>/`; the host cuts what the calling session sees, so the complete tool result is kept next to each record as `<trial>.full.txt`.
