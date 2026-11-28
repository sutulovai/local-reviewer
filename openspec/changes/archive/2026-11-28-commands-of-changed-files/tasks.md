## Implementation slices

- [x] Extract the commands of the nearest command-definition file walking up from each changed source file, marking commands of unchanged definition files `defined in <path> (unchanged)`, stopping the walk at the repository root, at the first definition file found, and at a `node_modules` directory; tests first on written fixture trees: nearest-wins in a nested layout, an unchanged file's commands with the unchanged mark, two changed files under two different packages listing only their own, a changed file with no definition file anywhere listing nothing, a definition file above a `node_modules` directory not followed.
  Covered by test/project-commands.test.mjs (21 tests; the extraction is now asynchronous and takes the repository root).
- [x] State in both diff prompts, when unchanged definitions are listed, that these commands read the changed files although their definitions did not change; keep everything else as it is.
  Covered by test/review-prompt.test.mjs: sentence present in single and batch prompts after the unchanged command line, absent when every command comes from changed files.
- [x] Count a command as mentioned when the report names it by its path or script name, test first; replayed over the saved series K case 36 report: the report's `scripts/cleanup_tmp.sh` now suppresses the command, and the one entry the saved run appended under "Project commands the report did not mention" is the only difference.
  Covered by test/project-commands.test.mjs: mention by path and by script name, name commands keep the old word boundary.
- [x] State the extraction, the prompt sentence, and the mention rule in REVIEW-REFERENCE.md.
- [x] Run `npm test`, `npm run build`, `python3 -B scripts/check.py`, and `openspec validate --all --strict`.
  245 tests pass (3 skipped live-host tests); build clean; check.py passes; openspec validate --all --strict passes.
- [x] Measure on the reverted lint fix, seven runs: 5 of 7 named the failing command, against 2 of 5, 3 of 5 and 2 of 5 before. One series of seven runs does not separate a real gain from run-to-run spread; the earlier series pooled 7 of 15.
