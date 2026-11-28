# Proposal

## Why

The plugin decides "did the report cite this fact?" by searching the report text for the literal string `path:line`. Reviewers routinely cite a span instead — `OperatorAsk.kt:146-152` — or a list — `file.ts:12, 15`. The literal search misses both, so every appended list names facts the report actually cited (measured on the phase-D records: accepted documented limits, untraced references, unaddressed comments).

## What Changes

- A shared pure function `cites(report, path, line)` replaces every literal `path:line` substring check: `unaddressedComments`, `untracedDefinitions`, `acceptedLimits`, `limitsAgainstSpec`. It counts a citation when the path is followed by a line list that contains the line, alone, inside a range `a-b`, or in an open range `a-` / `-b`, with spaces allowed after commas. The path must be preceded by a non-word character and followed by `:` and the line list, so `a/x.ts` does not match inside `b/a/x.ts`.
- The unused-code claim check keeps its name-based detection: it never compared `path:line` strings, so it has no literal check to replace.
- No other appended list or behavior changes.

## Capabilities

### New Capabilities

### Modified Capabilities
- `behavior-review`: the requirement "Judge each reference of a changed definition" gains the scenario where a reference cited as part of a line range counts as cited; the requirement "Do not report a documented limitation as a defect" gains the scenario where a candidate cited by a covering range counts as reported against a spec.

## Impact

- `src/report-shape.ts`: `cites` and the line-list matcher.
- `src/comment-lines.ts`, `src/changed-definitions.ts`, `src/review-coverage.ts`: the four replaced checks.
- Tests: additions to `test/report-shape.test.mjs`, `test/comment-lines.test.mjs`, `test/changed-definitions.test.mjs`, `test/review-coverage.test.mjs`.
- Docs: one sentence in `REVIEW-REFERENCE.md`.
- Replay: `playground/results/phase-e-replay/` recomputes every saved appended list over the whole saved corpus with the new check; the three `phase-d-limitation` records are binding acceptance.
