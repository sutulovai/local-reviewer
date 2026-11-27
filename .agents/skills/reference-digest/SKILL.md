---
name: reference-digest
description: Use when asked to update the local reference checkouts, find what changed in them since the last look, and judge whether any of it is worth borrowing.
---

# Digest the reference checkouts

`reference/` holds optional local Git checkouts of other tools. Each child directory is one checkout. Nothing in the published package may depend on them, and nothing leaves this session as a copy.

## Stop conditions

Return `No references` when `reference/` is absent or holds no Git checkout. Do not clone anything, install anything, or ask for credentials. A checkout that fails to fetch is reported with its error and skipped.

## Update and find the delta

`reference/.seen.json` maps each checkout name to the commit that the last digest read. For each checkout:

```sh
git -C reference/<name> fetch --depth 200 origin
git -C reference/<name> log --oneline <seen>..FETCH_HEAD
git -C reference/<name> diff --stat <seen>..FETCH_HEAD
```

Use `FETCH_HEAD`, never the local `HEAD`: the checkout itself is never advanced. When no commit is recorded, or the recorded one is not reachable within the fetched depth, this is a first look: read `git log --oneline -200 FETCH_HEAD`, skip the diff, and say in the report that the range is a first look. Do not run `pull`: a merge is never wanted.

The commit to record is always the `FETCH_HEAD` you read. Write it in the same turn that delivers the report.

## Read for transferable decisions

A change is a candidate only when it shows a **decision plus its evidence**: a measured result, a failing case that a test now covers, or a stated trade-off. Skip releases, dependency bumps, refactors and renames. A terse commit message is not a reason to skip: read its diff before deciding. Say in the report how many commits you judged from the message alone.

For each candidate, establish three things from the source, with file and line:

1. The problem it solves, in our terms.
2. The evidence that it solves it.
3. Its cost: extra model calls, latency, new state, or a new failure mode.

## Check what we already have

Read the active change (proposal, spec, `tasks.md`) and the code path the candidate would touch, **in the working tree, including uncommitted changes**. Checked tasks alone understate what exists. A candidate is not a gap when our code already covers it. When instructions request a behavior but no check enforces it, report that distinction; it is the most common kind of real gap.

## Report

One table, then a recommendation per candidate:

| Candidate | Problem | Their evidence | Our state | Borrow |
|---|---|---|---|---|

Borrow is one of: **borrow** (improves a named scenario, cost acceptable), **adapt** (the idea applies, their design does not fit), **skip** (already covered, unproven, or too costly). Name the spec scenario or task each `borrow` would advance.

Restate every candidate in this project's vocabulary. Do not carry over their command names, tool names, file names, product names or incident references, and do not quote their prompts at length.

Borrowing is a proposal. Implementation starts only after the user approves it, then goes through a spec change and one slice.
