# Tasks

## Implementation slices

- [x] Add the unattended instruction sentence as a shared constant in `src/review-batches.ts`, append it as the last sentence of `REVIEW_TOOL_DESCRIPTION` in `src/index.ts`, and as the last line of `batchesQuestionResult` (the result keeps exactly one question sentence). Covered by test/batch-runner.test.mjs (description contains the sentence once) and test/review-batches.test.mjs (result ends with the instruction line; exactly one question mark).
- [x] Add one scenario "An unattended session answers the question itself" to the MODIFIED requirement "Review the current diff in context" in the delta; the requirement text stays at 491 characters.
- [x] Add one sentence to REVIEW-REFERENCE.md where the question result is described, and extend the quick-start long-review sentence in README.md with the unattended re-call.
