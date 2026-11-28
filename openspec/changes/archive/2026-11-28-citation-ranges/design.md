# Design

## Context

Four checks decided citation by `report.includes("path:line")`. Saved phase-D records show reviewers citing spans (`OperatorAsk.kt:146-152`) and lists (`file.ts:12, 15`); the literal check misses both, so facts the report cited were appended as uncited, and in the three `phase-d-limitation` records the accepted-limits list kept a comment the findings had reported through a range.

## Goals / Non-Goals

- Goal: one shared matcher, `cites(report, path, line)`, used by every appended-list check.
- Non-Goal: changing what the reviewer is asked to write; changing any list other than how citations are counted; touching the unused-code claim detection, which matches definition names, not locations.

## Decisions

- `cites` lives in `src/report-shape.ts` next to the existing citation patterns; `comment-lines.ts` and `changed-definitions.ts` already sit below it with no import cycle.
- Grammar: after the path, `:` followed by a comma-separated list of `\d+`, `a-b`, `a-` (line a or above), `-b` (line b or below); spaces allowed around commas. Spaces inside a range (`10 - 15`) are not a range.
- Path boundary: the character before the path must not be a path character (`[A-Za-z0-9_./-]`), so a longer path such as `src/a/x.ts` never counts as citing `a/x.ts`; backtick, whitespace, punctuation, and the start of the report all allow a match. The path must be followed directly by `:` and the line list, so a path mentioned without lines never counts.
- Every occurrence of the path is checked, so `a.ts:3 … a.ts:20-25` counts for line 22.
- The replay strips the plugin-appended lists from each saved composed result before rechecking, because the lists themselves carry `path:line` strings that would otherwise match trivially.

## Risks / Trade-offs

- A reviewer writing an overlapping but wrong range (`src/a.ts:1-100` for one defect) now suppresses the append for any line inside it; accepted, because the list exists to catch missing citations, not to grade citation precision.
- The replay recomputes each recorded entry independently, so a definition header drops only when every recorded reference under it drops; references hidden by the 20-entry cap are not re-checkable and are reported as such.

## Open Questions

None; binding acceptance is fixed by the three `phase-d-limitation` records.
