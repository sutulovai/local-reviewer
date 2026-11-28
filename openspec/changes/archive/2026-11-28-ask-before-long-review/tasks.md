# Tasks

## Implementation slices

- [x] Add the `batches` gate helpers to `src/review-batches.ts`: `ASK_BATCH_THRESHOLD`, `batchesInput`, `needsBatchesQuestion`, `selectedBatchCount`, and `batchesQuestionResult` (coverage line first, batch count, names, worst-case estimate, one question). Covered by test/review-batches.test.mjs (threshold pinned at five; the question fires over five with no input; the result shape with a ceil-based estimate and exactly one question mark; strict parsing; clamp and the inert input at five or fewer).
- [x] Add the deferred not-reviewed section to `mergeBatchResults` with its own reason and a fallback head that counts only attempted batches. Covered by test/review-batches.test.mjs (section after the reviewed batches, paths listed, no timeout claim, head counts two of three).
- [x] Wire the gate and truncation into `src/index.ts`: schema input `batches` (integer or "all"), description sentence telling the calling session to put the question to the user and call again with the answer as `batches`, the question return before any child session starts, and the prefix slice feeding the pool and merge. Covered by test/batch-runner.test.mjs (description instruction) and the review-batches unit tests for every branch.
- [x] Update README.md quick start, REVIEW-REFERENCE.md (status bullet, how-it-works steps, verify section, limitations), and docs/production-readiness.md (open decision 2 recorded as decided, the long-review not-proven line).
