## Implementation slices

- [x] Agree on the host entry point and read-only access boundary. Verify a local repository with no remote.
- [x] Select the current diff, including untracked files. Account for excluded and unreadable inputs.
- [x] Search the whole repository, including tests, fixtures, configuration and string references, before reporting code as unused or dead.
  Covered by unit tests of the code paths the plugin controls only: the claim word list with definition extraction and the appended contradiction lines (test/review-coverage.test.mjs), and the prompt rule with the definitions as facts in both prompts (test/review-prompt.test.mjs). The reviewer's own behaviour — whether it heeds the search — is covered by trials only.
- [x] Recognize a comment that names both a limit and its revisit condition; skip that limit as a defect unless the condition is already met in this repository.
  Covered by unit tests of the code paths the plugin controls only: the line-pattern detection (test/comment-lines.test.mjs), the prompt rule with the candidates as facts (test/review-prompt.test.mjs), and the result list of accepted limits (test/review-coverage.test.mjs). The reviewer's own judgement — whether a revisit condition is truly met — is covered by trials only; rerun the series E trial "Comment claiming a defect is intended" on a new build.
- [x] Produce the report shape: one-line verdict, one numbering sequence across all findings, one-or-two-sentence findings with `path:line`, full prose for security findings, closing not-verified list.
- [x] Establish findings only by reading the repository; list anything needing execution or network access as not verified.
- [x] State the attempted path and what exists instead whenever a needed read fails. 
  Diff prompts carry the rule with tests; a failed read inside the child session is not observable by the plugin (see Open Questions), so the reviewer's compliance is covered by trials only.
- [x] Record what each compared evaluation run could load; mark runs with different loaded sets as not comparable.
- [x] Validate the evaluation checker against a known-good and a known-bad review result before it scores a real one.
- [x] Report a changed decision that affects an unchanged caller. Reject a candidate when a downstream guard prevents the alleged impact.
- [x] Trace a named flow across a handoff. Distinguish evidence of the final result from a missing consumer.
- [x] Run the implemented reviewer against both blinded localized-export revisions and record separate outcomes.
- [x] Prepend a computed coverage line to every diff result: changed paths, offered with a patch, listed without one and why, batch count. Move appended lists below the reviewer's report. Decisive evidence: the series A large-diff result.
- [x] Split a large diff into batches: connected groups of paths that reference each other's changed definitions, otherwise by directory; one restricted child session per batch, at most three at once; a caller's batch receives the changed callee's patch as context; one numbering sequence with duplicates removed; a failed batch is named as not reviewed.
- [x] Compare the batched result against the single-reviewer result on the same diff. Compared on one 438-path diff (2026-11-28): the single session cited 6 changed paths; batched runs cited 52 to 69. A single session no longer exists above the patch budget, so the baseline is the record from before batching.
- [x] Put the findings of all batches before per-batch notes and not-verified lists, and cap the appended mechanical lists, so a result cut by the host at about fifty thousand characters loses detail before it loses findings. Decisive evidence: the 35-batch series C result.
- [x] Decide the fate of the shape repair turn: removed — it fixed 0 of 47 issues across two observed firings and 45 issues remained after it fired in 31 runs; remaining shape issues are listed, not repaired.

The trial campaign for real repositories is described in `.agents/skills/review-quality/references/trial-campaign.md`; its series B and E are not started.

The synthetic fixture and contributor checks are prerequisites, not evidence that any product slice is complete.
