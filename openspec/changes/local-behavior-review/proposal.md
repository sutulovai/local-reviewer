## Why

A list of reviewed files cannot tell a developer whether a request reached the right consumer or produced the right stored result. Lingadingo's snapshot runner already asks reviewers to follow handoffs, but its report validator accepts flow reviews without a trace. The local plugin should make these gaps visible and help developers find defects that span files.

## What Changes

- Introduce two ways to start a read-only review: the current working diff or a named behavior in the checkout.
- Define evidence for a defect, a completed trace, and a partial review.
- Evaluate the reviewer against known faulty and corrected revisions before claiming better detection.

## Capabilities

### New Capabilities
- `behavior-review`: Local diff and whole-flow review with source-backed findings and explicit gaps.

## Impact

Standalone plugin requirements. OCR and the LMRU repositories are references only. This proposal does not select an implementation language, storage engine, model, or worker strategy.
