## Implementation slices

- [x] Extract project command facts from the selected inputs, tests first on written fixtures: a changed `package.json` scripts section, `Makefile` targets, `pyproject.toml` and `setup.cfg` script sections, scripts under a `scripts/` directory, changed build or configuration file names, and the no-command-definition fallback that says the commands themselves were not read.
  Covered by test/project-commands.test.mjs (14 tests over written fixtures).
- [x] Carry the facts and the requirement statement into both diff prompts, keeping the existing rule about a failing command.
  Covered by test/review-prompt.test.mjs: facts block, not-read fallback, absence without facts, rule present in single and batch prompts.
- [x] Append to the composed diff result, under its own heading and capped like the other appended lists, the commands the report did not mention at all; tests first.
  Covered by test/review-coverage.test.mjs: append with heading, mention by bare name suppresses, order before the excluded list, cap at twenty, no heading without commands.
- [x] State the extraction, the prompt block, and the appended list in REVIEW-REFERENCE.md.
- [x] Run `npm test`, `npm run build`, `python3 -B scripts/check.py`, and `openspec validate --all --strict`.
  235 tests pass; build clean; check.py passes; openspec validate --all --strict passes.
- [x] Measure on the reverted lint fix, five runs: 2 of 5 named the failing command, against 2 of 5 and 3 of 5 before this change. The change did not raise detection on that diff; controls stayed clean (0 of 4 invented commands) and three seeded command cases stayed at 3 of 3.
