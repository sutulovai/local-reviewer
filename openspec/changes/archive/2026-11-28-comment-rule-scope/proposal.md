# Proposal

## Why

The plugin reports every added comment that does not say why it exists, in every repository. On a repository whose own instructions set no such rule, three comment remarks among seven findings were reported (2026-11-28 trial): the plugin imposed its own convention on projects that never adopted it.

## What Changes

- The comment rule (every added comment must say why it exists) applies only when the reviewed repository's own instructions require a reason for comments.
- Detection reads the instruction file at the reviewed repository's root — `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md` — and accepts the rule when the file's text contains the word "comment" and a reason phrase ("reason tag", "must say why", "states why", "why it exists") or a zero-by-default phrase ("no comment", "comments are not allowed"), matched case-insensitively.
- When no such instruction is found: no comment facts are listed to the reviewer, the prompt asks for no comment findings, the appended list of unaddressed comments is not produced, and the result states in one line that comments were not judged because the repository sets no rule.
- When such an instruction is found, behavior stays as before.

## Capabilities

### New Capabilities

### Modified Capabilities
- `behavior-review`: the requirement "Report unexplained comments added by a diff" becomes conditional on the reviewed repository's own comment rule.

## Impact

- `src/comment-rule.ts` (new): instruction-file detection.
- `src/review-prompt.ts`, `src/review-coverage.ts`, `src/index.ts`: gate the comment facts, the prompt rule, and the appended unaddressed list on the detection.
- Tests: `test/comment-rule.test.mjs` (new), additions to `test/review-prompt.test.mjs` and `test/review-coverage.test.mjs`.
- Docs: `README.md`, `REVIEW-REFERENCE.md`.
