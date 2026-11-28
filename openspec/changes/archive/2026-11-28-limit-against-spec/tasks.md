# Tasks

## Implementation slices

- [x] Add the spec-contradiction rule to the documented-limit candidates block of both diff prompts. Covered by test/review-prompt.test.mjs (rule present in both prompts, inside the candidates block, requiring the citation, the disagreement statement, and no accepted-limit naming).
- [x] Add `limitsAgainstSpec` detection and the one-line addition under the documented-limits list in `composeDiffResult`; keep the exclusion-by-citation behavior. Covered by test/review-coverage.test.mjs (line added on citation plus spec word; no line for citation without a spec word, spec word without a candidate citation, or an unnumbered remark; reported candidate not listed as accepted).
- [x] Update REVIEW-REFERENCE.md where it states the documented-limit rule; README.md states no documented-limit rule and needs no change.
