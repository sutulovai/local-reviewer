# Context

Series L measured effect (2026-11-28): the appended list of commands the report did not mention names development commands (`test:watch`, `preview`) that a diff cannot make fail, so the list shows an item in 5 of 7 runs. For the lint fix the fact list holds nine commands, of which four are check commands (`build` twice, `lint`, `test`); a report that answers for `build`, `lint` and `test` still gets `test:watch` appended, and the caller learns the section carries noise.

## Goals / Non-Goals

- Goal: only commands a source change can make fail are listed to the reviewer as facts and tracked by the appended list.
- Goal: the rule stays a small explicit word set a reader can state from memory.
- Non-Goal: a classifier of every script's purpose; names outside the word set are not listed, and the changed definition files are still named when nothing is.
- Non-Goal: changing the mention check, the nearest-definition-file walk, the changed-config-file list, or the prompt block's shape.

# Decisions

- `isCheckCommandName` lowercases the name, rejects it when it contains watch, serve, dev, start, or preview, and otherwise matches its non-alphanumeric-separated tokens against lint, test, build, typecheck, check, validate, verify, format, fmt, migrate, compile. `type-check` matches through the `check` token, `typecheck` as its own token, and `test:unit` and `lint:fix` through their first token. The substring exclusion runs first, so `test:watch` and `lint:watch` never list even though their tokens contain check words.
- The filter applies at the two aggregation points — the changed-file extraction and the unchanged-definition walk — through one `checkCommands` helper that reuses the existing `commandName` fact shape: script name for `npm run` and `make` commands, entry name for pyproject and setup.cfg entries, basename for a `scripts/` path. The `scripts/` directory rule keeps listing the file by its path but only when its file name names a check, so `scripts/check.py` lists and `scripts/deploy.sh` does not.
- The appended-list requirement is worded against "each listed command" and needs no delta; narrowing the list narrows the appended list with it.
- Alternative: keep development commands in the prompt but exclude them from the appended list only — rejected; the reviewer would still answer for commands no source change can fail, the same noise one step earlier.

## Risks / Trade-offs

- [A project's real check command named outside the word set, such as `tsc` or `pytest`, is not listed] → the set covers the words the reporting rule itself names (build, lint, type check, test, migration); the fallback still names changed definition files and says the commands were not read, and widening the set is one array literal.
- [The substring exclusion can drop a check-looking name, such as `restart`] → exclusion before matching errs toward fewer listed commands; a missed command costs one unlisted fact, a noisy list costs caller trust in the section that does matter.

# Migration Plan

No interface change: `projectCommandFacts` keeps its signature and callers. Tests for the word set, compounds, exclusions, unchanged walk and `scripts/` entries land first; the saved series L reports replay with the filtered facts, and seven fresh runs against the 5-of-7 baseline remain to be measured.

# Open Questions

None.


## Measured effect

Ten identical runs on the reverted lint fix named the failing command in 9. Pooled over the three series since commands were shown to the reviewer: 16 of 25, against 7 of 15 before. One miss gave the verdict "no defects found, no command can fail", the same wrong claim as every earlier miss. The appended list of commands the report did not mention was empty in all 18 runs of the series. In one run the reviewer wrote the finding as a heading (`## Finding 1`) instead of a numbered line: the result's count and a later recount of the saved text disagree by one for that run.
