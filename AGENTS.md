# Agent instructions for local-reviewer

This local plugin reviews the current Git diff or traces a named workflow through the checkout. It must work without a separately deployed review service.

## Specs and verification

- Start with `openspec list` to find active proposals. Read the applicable requirements under `openspec/specs/` and any active change under `openspec/changes/` before changing behavior.
- Update the spec alongside a behavior change and run `openspec validate --all --strict`.
- Judge review quality against faulty and corrected revisions using the same neutral request. File counts alone do not establish that the reviewer followed a handoff or found a defect.

## Local development references

- `reference/` contains optional local research checkouts. Never stage, commit, or publish their contents.
- Do not import from `reference/` or require it for builds, tests, or reviews. A fresh clone must work without it.
- Keep machine-specific paths, internal repository URLs, and credentials out of tracked files.
