# Tasks

## Implementation slices

- [x] Detect the repository's own comment rule: read `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` at the reviewed repository's root and accept the rule when the text names comments and requires a reason. Covered by test/comment-rule.test.mjs (rule present; rule absent; comments mentioned without a required reason; case-insensitive phrases).
- [x] Gate the comment facts and the comment-finding rule in both diff prompts on the detection. Covered by test/review-prompt.test.mjs (no comment block and no comment rule when the repository sets no rule; documented-limit candidates still listed).
- [x] Gate the appended unaddressed-comments list and add the one-line "comments were not judged" statement to the result. Covered by test/review-coverage.test.mjs.
- [x] Wire the detection into the diff review path in src/index.ts; flow reviews never judged comments and stay unchanged.
- [x] Update REVIEW-REFERENCE.md where it states the comment rule.
