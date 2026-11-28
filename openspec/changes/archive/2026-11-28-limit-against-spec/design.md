# Design

## Context

The archived design records (2026-11-28, three runs): a comment calling a wrong behavior a documented limit, in a repository whose specification mandates the opposite, was accepted as a limit whose condition is not met and reported as a finding at once. The operator decided the specification must stay current.

## Goals / Non-Goals

- Goal: one finding resolves the conflict, and the result shows the caller that a limit was reported against a specification.
- Non-Goal: reading the repository's specification files in code; judging which of the two is right stays with the reviewer.

## Decisions

### The rule lives in the limit-candidates block

`limitCandidatesBlock` is shared by `reviewPrompt` and `batchReviewPrompt`, so one added paragraph reaches both prompts, and only when at least one candidate exists. The mandated wording names the comment's path and line, states that the limit and the spec disagree and which of the two the change must update, and forbids naming the comment as a documented limit whose revisit condition is not met.

### Detection is citation plus a spec word in a numbered finding

`limitsAgainstSpec(report, commentLines)` returns the candidates some numbered finding cites by `path:line` while that finding's text matches `/\bspec(?:ification|s)?\b/i`. The prompt mandates wording that contains "spec", so matching the mandated content keeps detection deterministic without reading specification files. A finding that cites a candidate without a spec word (the measured condition-met case) adds no line and keeps today's exclusion-by-citation behavior. Unnumbered remarks never count.

### The line renders under the documented-limits heading whenever the detection fires

The heading now renders when the accepted list is non-empty or the detection fired. The line is appended after the capped accepted entries, outside the cap, because it is one statement, not an entry. In the measured case the reported candidate is already excluded by citation, so the heading would otherwise be absent and the caller would not learn the conflict was resolved.

## Risks / Trade-offs

- A condition-met finding that also says "spec" marks the candidate as reported against a specification. Accepted: the prompt's own wording separates the cases, and the line states only what the plugin can verify — that a numbered finding citing the candidate names a specification.
- A disagreement phrased without the word spec adds no line. Accepted: the same class of textual limit as the unused-code claim words.

## Migration

No data or configuration moves.
