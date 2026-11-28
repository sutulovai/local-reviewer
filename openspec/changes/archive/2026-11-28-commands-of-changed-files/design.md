## Context

Series K, pair `lint` (revert of 3235bfd1, 23 paths): the failing `npm run lint` is defined in `frontend/app/package.json`, which the diff does not touch; the diff changes `frontend/app/src` sources that command reads. The fact block lists only `frontend/backoffice` commands from the changed `frontend/backoffice/package.json`. Run k1-lint-1 answered for lint with "No longer defined — intended removal" and reported no findings; 3 of 5 runs did this. Same series, case 36: the report names `scripts/cleanup_tmp.sh`, yet `cases/36-shell-syntax-validate/scripts/cleanup_tmp.sh` is appended as unmentioned — the mention check's lookbehind `(?<![\w$@/-])` rejects a `/` directly before the script name.

## Goals / Non-Goals

- Goal: a changed source file brings its own package's commands as facts, whether or not the definition file changed.
- Goal: a report naming a command by path or script name counts as a mention.
- Non-Goal: parsing `go.mod`, `Cargo.toml`, Gradle and Maven; they stay boundary files that yield no invented command names.
- Non-Goal: reading files outside the repository working tree.

## Decisions

- `projectCommandFacts(inputs, directory)` becomes asynchronous and takes the repository root. For each changed file that is not itself a definition file, it walks up from the file's directory to the root; the first directory holding any command-definition file (`package.json`, `Makefile`, `makefile`, `pyproject.toml`, `setup.cfg`, `go.mod`, `Cargo.toml`, `pom.xml`, `build.gradle`, `build.gradle.kts`, `settings.gradle`, `settings.gradle.kts`) wins. It parses that directory's package/Makefile/pyproject/setup.cfg files, marks commands from files the change does not touch as `defined in <path> (unchanged)`, and reads nothing above the winner. A `node_modules` segment stops the walk. Existing behavior for changed definition files, the `scripts/` directory rule, and the changed-config-file list stay as they are. Alternative: shipping the walk to the reviewer as a search instruction — rejected; the fact list must not depend on the reviewer searching unprompted, which series J and K measured at 2 of 5.
- Unchanged definition files are read from the working tree through `fs.readFile`; a missing or unreadable file yields no commands and the walk continues upward only from directories that hold no definition file at all. Multiple changed files resolving to the same definition file list its commands once.
- `commandsBlock` adds, when any listed command comes from an unchanged definition file, the sentence: "These commands read the changed files although their definitions did not change; state for each whether the change can make it fail." Everything else in the block stays as it is.
- `unmentionedCommands` checks a path-command's script name with a word boundary that allows a preceding `/`, so `scripts/cleanup_tmp.sh` counts as a mention of `…/scripts/cleanup_tmp.sh`; name commands keep today's lookbehind. The check is re-run over the saved series K case 36 report and the difference is accounted for.

## Risks / Trade-offs

- [The walk reads the working tree, so a review of a different worktree state than the diff could pair a changed file with a since-moved definition file] → the same trade-off as the existing working-tree content use; the reviewer reads the same tree.
- [A nearest package.json inside node_modules would list a dependency's scripts] → the walk stops at a `node_modules` segment, so dependency manifests are never read.
- [Root-level fallback could flood a monorepository file with every package's commands] → the first definition file found wins and nothing above it is read.

## Migration Plan

One extra parameter on `projectCommandFacts`, awaited at its single caller in `src/index.ts`. Tests move to an on-disk fixture tree like the changed-definitions tests. No saved-report format changes; the mention fix is replayed on one saved report.

## Open Questions

None.


## Measured effect

Seven identical runs on the reverted lint fix named the failing command in 5, against 7 of 15 pooled over three earlier series. The two misses judged the application's code comment-only and its lint configuration untouched, which is the same wrong claim as before: the empty catch blocks the change created violate a rule that forbids them. Controls and the seeded case stayed clean. A side effect to remove: the appended list of commands the report did not mention names development commands (`test:watch`, `preview`) that a diff cannot make fail, so the list shows an item in most runs.
