## Why

A file checklist cannot tell a developer whether a request reached the right consumer or produced the right stored result. A reviewer should show the handoffs it verified and where the evidence ends.

## What Changes

- Introduce two ways to start a read-only review: the current working diff or a named behavior in the checkout.
- Define evidence for a defect, a completed trace, and a partial review.
- Evaluate the reviewer against known faulty and corrected revisions before claiming better detection.

## Capabilities

### New Capabilities
- `behavior-review`: Local diff and whole-flow review with source-backed findings and explicit gaps.

## Impact

The plugin must work from a public checkout without another review tool or service. This proposal does not select an implementation language, storage engine, model, or worker strategy.
