# Proposal: flow-trace-verdict-repair

## Why

A wave of 35 live flow reviews on one application repository (2026-12-01, `zai-coding-plan/glm-5.3-flash`, full reports kept outside this repository) returned `Trace: partial` 35 times and `Trace: complete` never. Two plugin-side causes:

1. Twelve reports wrote an explicitly empty unresolved list with a closing explanation, such as `None. Every handoff listed above was connected by citing both sides.` The empty-marker rule matched only a bare `None`, so each of those traces was reported partial.
2. Sixty-six verified-handoff lines cited one location, and 20 of them cited a range in the same file as a bare line number, such as `` `AuthController.java:89`, body at `:91-94` ``. The citation rule ignored the bare number, so those handoffs did not count as two-sided.
3. About sixteen reports listed real gaps, and several said the reviewer did not open a file the repository holds (`I did not read frontend/backoffice/`). The reviewer still had its read tools, but no repair turn ran: the one repair turn fired only for an undeclared trace. Seven further reports declared verified handoffs without an unresolved section and also had no way to reach a verdict.

## What Changes

- An unresolved section counts as explicitly empty when each line opens with an empty marker followed by a sentence end, an em dash or a colon, not only when the marker stands alone.
- A bare line number after a cited path, such as `:52-60` after `src/api.ts:40`, counts as a location in that file when the two sides of a handoff are counted.
- The one repair turn also runs for a partial trace. Its message tells the reviewer to read the files it said it did not open before keeping a handoff unresolved, then to reply with only the two handoff sections.
- A repair reply that declares no handoff section leaves a partial verdict unchanged and the result says so.
- After a repair reply declares the handoff sections, the returned report carries the repaired sections in place of the first report's sections.

## Impact

- `src/flow-review.ts`: empty-marker rule, repair condition, repair message, section replacement.
- `src/index.ts`: repair dispatch for a partial trace.
- `test/flow-review.test.mjs`, `test/review-session.test.mjs`: the scenarios above.
- `REVIEW-REFERENCE.md`, `README.md`: the repair rule and the empty-list rule.

Not changed: `overlong_finding`. The same wave flagged it in 34 of 35 reports (107 of 119 findings; median 5 sentences and about 700 characters). The archived design lists shape issues without a repair turn because a repair fixed 0 of 47 issues across 31 runs, and the cap is an operator decision.
