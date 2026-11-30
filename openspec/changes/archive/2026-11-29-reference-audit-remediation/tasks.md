# Tasks: 2026-11-29 reference-audit remediation

## Implementation slices

- [x] B1 Usable batch verdict. Files: `src/review-batches.ts`, `src/index.ts`, `test/batch-runner.test.mjs`, `test/review-batches.test.mjs`.
- [x] B1b Affirmative no-findings completion contract: both prompts mandate the exact line `No defects found.`; `usableBatchReport` accepts a finding-free report only with that exact line plus a Not verified section; the all-failed merge opens with a failure head and keeps per-batch preserved reasons and dispatch counts; a single-batch refusal is classified instead of returned as a review. Files: `src/review-prompt.ts`, `src/review-batches.ts`, `src/index.ts`, `test/review-prompt.test.mjs`, `test/review-batches.test.mjs`, `test/hooks.test.mjs`.
- [x] B2 Rejected controls are unconfirmed cleanup. Files: `src/review-session.ts`, `test/review-session.test.mjs`.
- [x] B3 Bounded repair-timeout interrupt with truthful stop state. Files: `src/index.ts`, `src/review-session.ts`, `test/review-session.test.mjs`, `test/flow-review.test.mjs`.
- [x] B3b A cancelled repair hands the possibly-running child to the final cleanup (`childMayRun: true`). Files: `src/index.ts`, `test/review-session.test.mjs`.
- [x] B4 One omission set across plan, prompt, coverage for the single batch. Files: `src/review-prompt.ts`, `src/index.ts`, `test/review-prompt.test.mjs`.
- [x] E1a Doubtful repeats adjudicated, not passed. Files: `scripts/score_case.mjs`, `test/eval.test.mjs`, `evals/cache-identity/README.md`.
- [x] E4a Narrow answer-marker content scan on both admission paths. Files: `scripts/prepare_case.py`, `tests/test_prepare_pair.py`, `evals/cache-identity/README.md`, `docs/production-readiness.md`.
- [x] E4b The pre-spawn leak gate takes the case's failure marker (`leak-check --failure-marker`, passed by the runner from `LOCAL_REVIEWER_FAILURE_MARKER`) so it scans what admission scanned. Files: `scripts/prepare_case.py`, `scripts/run_case.mjs`, `tests/test_prepare_pair.py`, `test/run-case.test.mjs`, `REVIEW-REFERENCE.md`.
- [x] B5 Read-or-disclose instruction for untracked paths. Files: `src/review-prompt.ts`, `test/review-prompt.test.mjs`.
- [x] Docs: stale sentences in `REVIEW-REFERENCE.md` and `docs/production-readiness.md` updated in the same change.

## Verification

- `npm test` (build + node suites) and `python3 -B scripts/check.py` (comment gate, openspec strict, python suites).
- Red first: each slice's regression fails on the unfixed tree, then passes.
- No live-model runs.
