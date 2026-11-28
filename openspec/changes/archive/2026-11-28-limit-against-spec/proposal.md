# Proposal

## Why

When a comment calls a wrong behavior a documented limit and the reviewed repository's specification forbids that behavior, the reviewer both accepted the limit and reported the behavior as a finding (2026-11-28, three runs recorded in the archived design). The result then states both outcomes, and the caller is left to resolve the conflict.

## What Changes

- Both diff prompts gain a rule in the documented-limit candidates block: when a candidate contradicts a requirement in the repository's specifications, the reviewer reports one finding that states the limit and the spec disagree and which of the two the change must update, citing the comment's path and line and the spec requirement it contradicts; the comment is then not named as a documented limit whose revisit condition is not met.
- The result adds one line under "Documented limits not reported as defects" when at least one candidate was reported against a spec. Detection is deterministic: a numbered finding that cites a candidate's `path:line` and contains the word "spec", "specs", or "specification" (case-insensitive).
- A candidate cited by a finding without a spec mention keeps today's behavior: excluded from the accepted-limits list, no extra line.

## Capabilities

### New Capabilities

### Modified Capabilities
- `behavior-review`: the requirement "Do not report a documented limitation as a defect" gains the spec-contradiction scenario.

## Impact

- `src/review-prompt.ts`: the limit-candidates block shared by both diff prompts gains the rule.
- `src/review-coverage.ts`: `limitsAgainstSpec` detection and the appended line in `composeDiffResult`.
- Tests: additions to `test/review-prompt.test.mjs` and `test/review-coverage.test.mjs`.
- Docs: `REVIEW-REFERENCE.md`. `README.md` states no documented-limit rule and needs no change.
