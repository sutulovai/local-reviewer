# Agent instructions for local-reviewer

This project builds a local plugin for diff and whole-flow reviews. The first change is archived; its [decisions and open questions](openspec/changes/archive/2026-11-28-local-behavior-review/design.md) still govern, and any behavior change starts as a new change under `openspec/changes/`. Start from [production readiness](docs/production-readiness.md) for the measured state and the next work.

## Choose a workflow

| Assignment | Read first |
|---|---|
| Scope, delegate, or implement one behavior | [reviewer-slice](.agents/skills/reviewer-slice/SKILL.md) |
| Compare reviewer output, tune a prompt, or add a quality case | [review-quality](.agents/skills/review-quality/SKILL.md) |
| Update the local reference checkouts and judge what to borrow | [reference-digest](.agents/skills/reference-digest/SKILL.md) |

These instructions also work by opening the linked files directly. The coordinator owns integration and verifies worker receipts. Ask the operator before spending model credits. Use `main` as the working branch; commit or push only when requested. After a commit or push, rebuild the plugin with `npm run build` and restart the OpenCode daemon (`opencode serve --service`) — it loads the plugin by local path from `~/.config/opencode/opencode.json` and keeps previously imported `dist/` modules cached until restart, so a rebuild alone leaves every running daemon on the old build.

## Specs and verification

- Start with `openspec list` to find active proposals. Read the applicable requirements under `openspec/specs/` and any active change under `openspec/changes/` before changing behavior.
- Every change must be present in specs: no code, config, or process change ships without a matching requirement in `openspec/specs/` (directly or via an active change under `openspec/changes/`). If no spec covers it, create or extend the OpenSpec change first, then implement.
- Update the spec alongside a behavior change and run `openspec validate --all --strict`.
- Judge review quality against faulty and corrected revisions using the same neutral request. File counts alone do not establish that the reviewer followed a handoff or found a defect.
- From the project root run `python3 -B scripts/check.py`; prerequisites are in the [README](README.md).

## Comments are not allowed by default

- A comment is permitted only when it names why it exists with one of these tags: `WORKAROUND:`, `EXTERNAL:`, `INVARIANT:`, `INCIDENT:`. Test files may also use the labels `# given`, `# when`, `# then`, and the same with `//`.
- `python3 -B scripts/check.py` rejects any other comment line as `path:line: comment without a reason tag`.
- When a comment would be needed to explain the code, change the code until it explains itself.

## Borrowed material carries no foreign names

- When you take a technique, prompt, or structure from another project, restate it in this project's terms. Do not carry over its command names, tool names, file names, product names, or incident references.
- Before finishing, search the files you touched for identifiers that this repository never defined. A name that resolves to nothing here is a leftover.

## Local development references

- `reference/` contains optional local research checkouts. Never stage, commit, or publish their contents.
- Do not import from `reference/` or require it for builds, tests, or reviews. A fresh clone must work without it.
- Keep machine-specific paths, internal repository URLs, and credentials out of tracked files.
