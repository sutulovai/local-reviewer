# Why

Series L (2026-11-28), seven identical runs on the reverted lint fix: in 5 of 7 the result appended, under "Project commands the report did not mention", commands a source change cannot make fail once — `test:watch` in four runs, and `preview` (twice) plus one `test` in the fifth. A list that shows an item in most runs teaches the caller to ignore it, and with it the one entry that could matter.

# What Changes

- The command extraction keeps only check commands: defining names that name lint, test, build, type check, check, validate, verify, format, migrate, or compile, or compounds of these (`test:unit`, `lint:fix`, `type-check`), and never names containing watch, serve, dev, start, or preview. The `scripts/` directory rule stays but applies the same name filter to the script's file name. The nearest-definition-file walk stays as it is.
- The appended list of commands the report did not mention tracks the same filtered list.
- One sentence in REVIEW-REFERENCE.md where the command facts are described.

# Capabilities

## Modified Capabilities

- `behavior-review`: the command fact list and the appended unmentioned list hold only check commands.

# Impact

`src/project-commands.ts` filters at its two aggregation points through one helper; `src/review-prompt.ts`, `src/review-coverage.ts` and the callers in `src/index.ts` keep their shape. Replaying the saved series L reports with the filtered facts: the replayed saved lists reproduce the seven saved appended lists exactly, and with the filter 6 of 7 runs append nothing while run 5 keeps only `npm run test`, the one check command its report never mentioned. Seven fresh runs against the 5-of-7 baseline remain to be measured.
