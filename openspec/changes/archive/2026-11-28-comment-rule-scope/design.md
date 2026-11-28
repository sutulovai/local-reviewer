# Design

## Context

The archived change made the plugin report every added comment that does not say why it exists. The trial record shows the rule misfires on repositories without such a convention: three comment remarks among seven findings (2026-11-28). The archived design lists "whether the comment rule belongs in every review" as an open question; the operator decided: apply it only where the repository's own instructions require a reason for comments.

## Goals / Non-Goals

- Goal: the comment rule is a property of the reviewed repository, not of this plugin.
- Non-Goal: making the rule a user-facing setting; changing the documented-limit feature, which keeps working on every repository.

## Decisions

### Detection is a root-file text check in `src/comment-rule.ts`

The plugin reads `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` at the reviewed repository's root (`ctx.location.directory`), file names exact. The rule counts as present when the file's text contains the word "comment" and one of the reason phrases ("reason tag", "must say why", "states why", "why it exists") or zero-by-default phrases ("no comment", "comments are not allowed"), matched case-insensitively. A missing file is not an error.

Rejected: parsing the instruction file's structure (heading levels, list syntax) — the conventions vary too much between repositories; a substring check is honest about being a heuristic.

### The gate is one boolean threaded through the diff path

`commentRulePresent` is read once per diff review in `src/index.ts` and passed to `reviewPrompt`, `batchReviewPrompt`, and `composeDiffResult` as a trailing `commentRule = true` parameter, matching the existing positional-argument style of those functions. When false: `commentLinesBlock` and the "Also report" rule are dropped from the prompts; `unaddressedComments` is not computed and the one-line statement "Comments were not judged: the repository sets no rule for comments." replaces the appended list.

### Documented-limit candidates stay ungated

`candidateLimitComments` serves the separate "Do not report a documented limitation as a defect" requirement, which is not conditioned on the repository's comment convention. The limit-candidates block therefore remains in the prompt when the comment rule is absent; only the comment-judging facts and rules are gated.

## Risks / Trade-offs

- The substring check can miss an instruction phrased outside the accepted phrases; the repository then keeps today's behavior minus the rule — comments are not judged. Accepted: the phrase list covers the conventions the operator named.
- A file that names a phrase without meaning the convention (a quote, a rejection of the rule) enables the rule. Accepted: false positives return to the previous behavior; the plugin does not interpret intent.

## Migration

No data or configuration moves. Repositories without an instruction file lose the comment findings they previously received; the one-line statement in the result makes that visible to the caller.
