## Why

Trial series J (2026-11-28) on a real reverted lint fix found the reviewer named the failing lint command in only 3 of 5 identical runs (2 of 5 in an earlier series). In the misses it reported no findings and reasoned only about the part of the change that has no command; the failing command appeared in its Not verified section without being connected to a finding. The commands a change can affect are invisible to the reviewer as facts, so stating their effect depends on the reviewer recalling them unprompted.

## What Changes

- The plugin extracts, from the selected inputs, the project's command definitions a change touches: a changed `package.json` scripts section, `Makefile` targets, `pyproject.toml` or `setup.cfg` script sections, and scripts under a `scripts/` directory; changed build or configuration files are named alongside, and when no command definition is changed, the configuration files that changed are listed with the statement that the commands themselves were not read.
- Both diff prompts state the requirement to judge each project command and carry the extracted command facts.
- The composed diff result appends, under its own heading, the commands the report did not mention at all, capped like the other appended lists.
- One line in REVIEW-REFERENCE.md where the appended lists are described.

## Capabilities

### Modified Capabilities
- `behavior-review`: the reviewer must state the effect on each project command a change can affect, and the plugin must surface the commands as facts and append the skipped ones.

## Impact

New pure module `src/project-commands.ts` with tests on fixtures; prompt and result composition in `src/review-prompt.ts` and `src/review-coverage.ts` gain a facts block and an appended list; `src/index.ts` passes the facts. Prompt text and an appended list change; no parser of saved reports changes, so no corpus replay applies.
