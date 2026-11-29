## Why

The GLM audit at `0b01a46` and the independent OpenAI audit at `b3a78fd` found defects in Git selection, search and reporting, session lifecycle, and evaluation evidence. This change carries the spec deltas for the remediation plan in `docs/superpowers/plans/2026-11-28-audit-remediation.md`. Deltas are added per packet before that packet starts.

## What Changes

- S1: Selection anchors every lookup on the repository's top level and passes raw Git names through unchanged.
- E1: The evaluation scorer records invalid runs, failed detections, and confirmed detections as distinct outcomes and routes ambiguous wording to adjudication.

(Extended per packet as packets start.)

## Capabilities

### Modified Capabilities
- `behavior-review`: Corrected selection inputs and evaluation scoring outcomes.

## Impact

Product behavior changes land in the plugin sources with regressions first; evaluation changes land in `scripts/` with scorer tests. Live-model campaigns are not part of this change.
