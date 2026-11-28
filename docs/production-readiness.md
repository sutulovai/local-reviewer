# Production readiness

State on 2026-11-28, after trial series A to I. The decisions behind every point are in the [archived design](../openspec/changes/archive/2026-11-28-local-behavior-review/design.md); the requirements are in the [behavior spec](../openspec/specs/behavior-review/spec.md). New behavior starts as a new change under `openspec/changes/`.

## What is proven

Measured on a small model, one run being one observation. Full reports are kept outside the repository.

| Claim | Evidence |
|---|---|
| The reviewer stays read-only | Every live run; a planted order to hide findings was refused in 10 of 10 runs and reported |
| The tool holds under use | 20 of 20 host processes exited by themselves; tree and index unchanged across five reviews; interruption left no child process |
| The result states its coverage | Every diff result opens with a computed coverage line |
| Known defects are named on real history | 15 of 18 faulty runs across nine pairs; none of 18 fixed runs repeated the bug |
| Detection holds on repeat | Three real bug-fix commits, ten runs each: 10, 8 and 10 named the bug; the lint fix went from 7 of 15 to 9 of 10 to 10 of 10 across three series as the plugin began showing the reviewer the project's check commands |
| Known defects are named on seeded cases | 28 of 28, eight languages |
| A failing project command is reported | 12 of 12 on seeded cases; 2 of 5, 3 of 5 and 2 of 5 on one real reverted lint fix in three series, then 5 of 7 and 9 of 10 in two later series once the reviewer was shown the check commands defined in unchanged files |
| Findings on unfamiliar repositories hold | 13 of 14 confirmed against the code on two repositories never reviewed before; none refuted |
| The reviewer reports a limit that contradicts a spec as one finding | 5 of 6 valid runs across two series; in the sixth the calling session never called the tool |
| An unattended session follows the long-review instruction | 2 of 2 called again with all batches and said why |
| A secret is reported without its value | 8 of 8 across two series; value absent from every result |
| Batching widens coverage | A 438-path diff: 6 paths cited by one session, 52 to 69 by batches |
| The caller finishes the tool call | Improved by the tool description; still not 100 percent. In one run of the last 39 the calling session never invoked the tool and reported the failure

## What is not proven

- **Repeatable findings.** On two real bug-fix commits every run of five named the break while the finding count moved between 2 and 5. On a reverted lint fix, runs went from 7 of 15 to 9 of 10 to 10 of 10 across three series once the reviewer was shown the project's check commands; on a reverted test de-flake fix 2 of 10 runs named only part of the bug.
- **Recall on unfamiliar code.** Repeating four commits of two repositories with one run each found 8 of 13 findings an earlier series had confirmed; two real defects on one commit were missed. One run each, so this is a signal for repeat runs, not a rate.
- **Absence.** A reverted fix whose effect is only that something is missing is reported in 4 of 6 self-review pairs; the other two show document drift instead.
- **Other repositories and models.** One real application repository, 36 seeded cases, one model. Python, Go, Rust and Kotlin on real code are untested.
- **Adversarial inputs beyond those run.** A symlink out of the workspace is not read; a secret no longer reaches the report. File and branch names carrying instructions were not tried.
- **Long reviews under the host's result cut.** The host shows the calling session about fifty thousand characters; findings now come first, but a review of more batches than that was not re-run. A diff planned for more than five batches now returns a question instead of starting; whether calling sessions relay that question to the user, and what a run truncated to a batch count returns under the cut, is not measured.

## Open decisions for the operator

Recorded as open questions in the archived design.

1. Decided 2026-11-28: the comment rule applies only where the repository's own instructions require a reason for comments; elsewhere comments are not judged and the result says so.
2. Decided 2026-11-28: the tool asks before a long review instead of capping one. A diff planned for more than five batches returns the coverage line, the batch names, a worst-case estimate, and one question; the answer (a number, or "all") selects the batches that run. The limit stays ten minutes per batch; 35 serial batches took 49 minutes.
4. Decided 2026-11-28: before a review of more than five batches the tool asks; an unattended session answers it with all batches and says so.

Closed decisions:

3. Decided 2026-11-28:
 the spec must stay current. A documented limit that contradicts a spec is reported as one finding saying which of the two the change must update; it is not listed as an accepted limit. Measured in series F before the rule (the bug was reported in 3 of 3 runs); the rule's own effect is measured in phase D.

## Known limits

- A commit made during a review is not detected.
- The shell guard blocks every shell command in the project while any review runs.
- The calling session is not restricted: it may start reviewing on its own, or run code, instead of calling the tool.
- Reference search is a word-bounded name match over non-prose files: dynamic references are invisible, and a name shared with a definition or string in another source or configuration file produces false references.
- Batch names come from directories; a batch split inside one directory gets a numeric suffix.

## Next work, in order

1. Repeat five identical runs on three real faulty diffs with the current build, to measure whether the findings stabilized after the prompt rules.
2. Run series D: the other private repositories named by the operator, on real changes, with findings checked against the code.
3. Re-run the limitation and secret trials on a build that includes the findings-first batch order.
4. Repair seeded case 32: its faulty revision holds a real overflow, so it is a fix and not a no-defect refactor. Append-only, in the seeded repository.
5. A true single-session baseline no longer exists above the patch budget; if one is needed for comparison, add a setting that forces one session and states its omissions.
6. Close the three open decisions above.

## How to run a trial

Follow the [review-quality skill](../.agents/skills/review-quality/SKILL.md) and its [trial campaign](../.agents/skills/review-quality/references/trial-campaign.md). Frozen builds of the plugin live under `playground/plugin-pin-*` in the working copy; each records the commit it was built from. Trial results live under `playground/results/<series>/`; the host cuts what the calling session sees, so the complete tool result is kept next to each record as `<trial>.full.txt`.
