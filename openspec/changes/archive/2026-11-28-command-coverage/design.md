## Context

Series J runs on one real reverted lint fix: 3 of 5 runs named the failing lint command, 2 reported nothing and reasoned only about parts of the change that no command reads. The prompt already carries the rule that a failing command is a finding, but no command names reach the reviewer as facts, so a run must recall the project's commands unprompted. See proposal.md — Why.

## Goals / Non-Goals

- Goal: the reviewer judges each project command from a fact list derived mechanically from the selected inputs.
- Goal: the caller sees which listed commands the report never mentioned.
- Non-Goal: reading or running the commands; the plugin never executes anything.
- Non-Goal: a full parser for every build system; the list stays small and the fallback states what was not read.

## Decisions

- Pure extraction in a new `src/project-commands.ts` over the selected `ReviewInput`s, using working-tree content when present and no file reads of its own. `package.json` scripts become `npm run <name>`, `Makefile` targets become `make <target>`, `pyproject.toml` `[project.scripts]`-style sections and `setup.cfg` entry-point names become the entry name, and a changed file under a `scripts/` directory is listed by its path. Alternatives: parsing `go.mod`, `Cargo.toml`, Gradle and Maven files — rejected; their commands belong to the toolchain, so those files are named as changed build files instead of yielding invented command names.
- Changed build or configuration files are recognized by basename (known build files, a `config` or `rc` or `tsconfig` name). When no command definition is extracted, the block lists these files and states the commands themselves were not read.
- Both diff prompts receive the same full fact list; a batch sees the whole change's commands, because a batch of source files must still judge the lint command whose configuration another batch changed.
- The result appends commands whose command string and defining name the report never mentions, word-bounded like the existing claim search, under "Project commands the report did not mention", capped at twenty entries by the shared cap. The check is mechanical mention, not judgment: a report that mentions a command without judging it is the reviewer's failure to see in the text, not one this list claims to fix.

## Risks / Trade-offs

- [Content parse sees the working tree, so a change that removes a script does not list the removed name] → the change still names the changed `package.json` and the reviewer reads its patch.
- [Bare command names can appear in the report without being judged] → the appended line tells the caller only that the report never mentioned the command; judgment stays with the caller.
- [A basename `config` match can name files no command reads] → the cost is one listed name and one prompt sentence.

## Migration Plan

No data or interface migration: new facts module, two extra optional prompt and result parameters, callers in `src/index.ts` updated in the same change.

## Open Questions

None.

## Measured effect

On the reverted lint fix the command was named in 2 of 5 runs after this change, against 2 of 5 and 3 of 5 before it: no gain on that diff. The three misses judged the removed backoffice lint script an intended removal and did not reach the violations in the other application. The plugin's fact block lists the commands defined in changed files only, so the failing command, defined in a file the diff does not touch, is not among them. The change is kept for what it does give: the reviewer answers for every listed command, controls invent none (0 of 4), the appended list names a command the report skipped, and seeded command cases hold at 3 of 3.
