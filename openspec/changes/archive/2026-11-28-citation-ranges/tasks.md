# Tasks

## Implementation slices

- [x] `cites(report, path, line)` in `src/report-shape.ts`, tests first in `test/report-shape.test.mjs`: exact line, inside a range, both ends of a range, open ranges `a-` and `-b`, comma lists with and without spaces, another path, a line outside every range, the path word-bounded on the left (start, whitespace, backtick, punctuation pass; `b/a/x.ts` and `src/a/x.ts` never count for `a/x.ts`), the path followed by no line list never counts, and every occurrence of the path is checked.
- [x] Replace the literal `path:line` checks with `cites`, one test per site first: `unaddressedComments` (`src/comment-lines.ts`), `untracedDefinitions` (`src/changed-definitions.ts`), `acceptedLimits` and `limitsAgainstSpec` (`src/review-coverage.ts`). A ranged citation now counts and a genuinely uncited fact is still appended. The unused-code claim check keeps its name-based detection; a test pins that a range-cited definition is still claimed.
- [x] Spec delta: MODIFIED "Judge each reference of a changed definition" with the range-citation scenario; MODIFIED "Do not report a documented limitation as a defect" with the range-cited limit-against-spec scenario; `openspec validate --all --strict` passes.
- [x] Replay over every saved record under `playground/results/` (`playground/results/phase-e-replay/`): each recorded appended-list entry rechecked with the new `cites()` against the saved report without the appended lists; the three `phase-d-limitation` records pass binding acceptance — `OperatorAsk.kt:150` no longer listed as an accepted limit and the one limit-against-spec line present.
- [x] One sentence in `REVIEW-REFERENCE.md` where the appended lists are described.
- [x] Run `python3 -B scripts/check.py`, `openspec validate --all --strict`, and `npm test`.
  291 tests pass (3 skipped live-host); check.py passes; openspec validate --all --strict passes; nothing committed.
