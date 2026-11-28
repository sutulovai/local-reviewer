## Implementation slices

- [x] Filter the fact list to check commands, tests first: each check word, compounds (`test:unit`, `lint:fix`, `type-check`), the watch/serve/dev/start/preview exclusions, unchanged-definition walk entries, and `scripts/` entries (`scripts/check.py` listed, `scripts/deploy.sh` not); `npm run dev` and `npm run test:watch` are absent from the facts. The Makefile, pyproject and setup.cfg fixtures moved to check-word entry names.
  Covered by test/project-commands.test.mjs: 7 new tests, 5 fixtures updated; 248 tests pass, 3 skipped live-host.
- [x] Spec delta: MODIFIED "List the project commands a change can affect" restricted to check commands, with the scenario where a definition file declares `dev` and `lint` and only `lint` is listed; `openspec validate --all --strict` passes.
- [x] Replay the saved series L reports with the filtered facts: the replayed saved lists reproduce the seven saved appended lists exactly (runs 1, 3, 4, 7 `npm run test:watch`; run 5 `npm run preview` twice, `npm run test`, `npm run test:watch`; runs 2, 6 none), and with the filter 6 of 7 runs append nothing while run 5 keeps only `npm run test`, the one check command its report never mentioned. Every dropped entry is a development command; no check command was ever appended in the saved runs.
- [x] One sentence in REVIEW-REFERENCE.md where the command facts are described.
- [x] Run `npm test`, `npm run build`, `python3 -B scripts/check.py`, and `openspec validate --all --strict`.
  248 tests pass (3 skipped live-host tests); build clean; check.py passes; openspec validate --all --strict passes.
- [x] Measure on the reverted lint fix, ten runs: 9 of 10 named the failing command (5 of 7 in the previous series; 7 of 15 pooled before the command facts existed). The appended list of commands the report did not mention was empty in all 18 runs of the series.
