# Proposal

## Why

A large diff runs one child session per batch: 28 to 35 batches took 31 to 49 minutes on a 438-path diff, and the calling session receives nothing until the whole run ends. The operator decided the tool must ask before starting such a run and choose its strategy from the answer.

## What Changes

- The `review_changes` tool gains an optional `batches` input: an integer, or the string "all".
- When the planned diff needs more than five batches and `batches` is not given, the tool reviews nothing. It returns a successful result carrying the coverage line, the number of batches, their names, a worst-case time estimate (ten minutes per batch divided by the batch concurrency, `ceil(batches / concurrency) * 10` minutes), and one question asking how many batches to review or whether to review all. The tool description tells the calling session to put that question to the user and call the tool again with the answer as `batches`.
- With `batches` as a number N, the tool reviews the first N batches in planned order and names every remaining batch as not reviewed with its paths, reusing the failed-batch naming shape. N larger than the plan is clamped to the plan.
- With `batches` = "all", every batch is reviewed, as today. Five batches or fewer run as today whether or not `batches` is given.

## Capabilities

### New Capabilities

### Modified Capabilities
- `behavior-review`: the requirement "Review the current diff in context" gains the ask-before-long-review gate, the batch-count truncation, and the "all" and five-or-fewer behaviors.

## Impact

- `src/index.ts`: the tool schema, description, gate, and the truncated batch flow.
- `src/review-batches.ts`: `batchesInput`, `needsBatchesQuestion`, `selectedBatchCount`, `batchesQuestionResult`, `ASK_BATCH_THRESHOLD`, and a deferred not-reviewed section in `mergeBatchResults`.
- Tests: additions to `test/review-batches.test.mjs` and `test/batch-runner.test.mjs`.
- Docs: `README.md` quick start, `REVIEW-REFERENCE.md`, `docs/production-readiness.md`.
