## Why

Series K (2026-11-28) on the same real reverted lint fix: the reviewer named the failing `npm run lint` in 2 of 5 runs. In the misses it concluded that lint "is no longer defined — intended removal" about the other application and missed the violations, because the command is defined in a `package.json` the diff does not touch and the fact list is built from changed files only. The same series also showed a report that names `scripts/cleanup_tmp.sh` still got that command appended as unmentioned.

## What Changes

- For each changed source file, the extraction walks up to the nearest command-definition file (`package.json`, `Makefile`, `pyproject.toml`, `setup.cfg`, `go.mod`, `Cargo.toml`, Gradle, Maven) and lists the commands defined there even when that file is unchanged, marked `defined in <path> (unchanged)`. Definition files above the first one found are not read, so a monorepository does not list every package's commands for every file; a `node_modules` directory stops the walk.
- Both diff prompts state, when unchanged definitions are listed, that these commands read the changed files although their definitions did not change.
- The unmentioned-command check counts a command as mentioned when the report names it by its path or by its script name, fixing the case where a report's `scripts/cleanup_tmp.sh` left the command listed as unmentioned.
- One sentence in REVIEW-REFERENCE.md where the command facts are described.

## Capabilities

### Modified Capabilities
- `behavior-review`: the command fact list covers the nearest definition file of each changed source file, including unchanged ones, and the appended list treats a path or script-name mention as a mention.

## Impact

`src/project-commands.ts` gains a directory walk over the repository working tree and a repository root parameter, so it becomes asynchronous; `src/index.ts` passes `ctx.location.directory` and awaits it. Prompt block and appended list in `src/review-prompt.ts` and `src/review-coverage.ts` keep their shape. No parser of saved reports changes format; the mention-check fix is verified against the saved series K report.
