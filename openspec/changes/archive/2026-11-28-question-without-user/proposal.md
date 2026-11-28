# Proposal: question-without-user

## Why

In a measured unattended run (phase D gate, records `playground/results/phase-d-gate/pd3-gate-1/2.json`) the tool correctly returned the batches question, but the calling session answered it itself ("Non-interactive run — can't ask. Assumption: … run all 28 batches") and both host processes ran past the 900 s timeout and were killed. The instruction to call again with `batches` = "all" when no user can answer reaches the calling session only through the tool description, which the session may not weigh when the question result is in front of it.

## What Changes

- The `review_changes` tool description gains one sentence: when no user can answer, because the session runs unattended, call this tool again with `batches` set to `"all"` and say in your reply that the choice was made for that reason.
- The batches question result carries the same instruction as its last line, so the calling session reads it together with the question. The result still asks exactly one question.

## Impact

- `behavior-review`: the requirement "Review the current diff in context" gains a scenario for an unattended session answering the question itself by re-calling with "all".
- `src/index.ts`: the tool description.
- `src/review-batches.ts`: the question result builder.
- Tests: additions to `test/batch-runner.test.mjs` and `test/review-batches.test.mjs`.
