# Design: flow-trace-verdict-repair

## Context

The trace verdict is derived by code from two declared sections. `Trace: complete` requires at least one verified handoff cited on both sides, no one-sided verified handoff, and an explicitly empty unresolved section. The wave evidence is in the proposal.

## Goals / Non-Goals

- Goals: an explicitly empty list with a closing explanation counts as empty; a partial trace gets the one repair turn; the returned report never shows a superseded unresolved list under a complete verdict.
- Non-Goals: changing the completeness rule, repairing shape issues, changing the diff review.

## Decisions

1. The empty marker may be followed by a sentence end, an em dash or a colon and then any text. A marker that continues into other words (`None broken outright.`) stays content. This accepts the closing explanations the reviewer writes and keeps the one observed line that hides a real gap on the partial path, where the repair turn now asks for a fresh declaration.
2. The repair runs for `partial` as well as `undeclared`, still once per review and inside the same ten-minute budget. Cost: one more child turn for a partial trace. The message differs per verdict: an undeclared trace is asked for the two sections; a partial trace is also told to read the files it did not open.
3. The verdict of a partial first report is replaced only by a reply that declares at least one handoff section. A reply that declares nothing would otherwise turn a partial trace into an undeclared one.
4. On a successful repair the first report's handoff sections are removed before the repaired sections are appended. Without this, a complete verdict sat above a stale list that still said a file was not read.
5. A bare line number resolves to the path cited before it on the same line, so `src/api.ts:40` and `:40` collapse to one location while `:52` is a second one. A number preceded by a digit is not a location, which keeps a time from counting. The `unresolvedHandoffs` list still returns full citations only.
