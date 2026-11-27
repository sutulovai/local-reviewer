## Context

The plugin reviews a developer's uncommitted changes inside a coding agent host. It must work from a local Git repository with no remote, no review service and no repository host account. Development started with a specification, a synthetic faulty/fixed fixture and contributor checks; the first two implementation slices followed.

## Goals / Non-Goals

- Goals: a review that a developer can check against the source; a read-only reviewer; no noise presented as a finding.
- Non-Goals for this change: posting comments to a repository host, running code or tests during review, a hosted service, a quality benchmark.

## Decisions

### The entry point is a plugin tool, not a command

The first implementation registered a command. On the observed host (v2.4.1), `opencode run` forwards slash-prefixed text to the model as plain text and never invokes plugin or configuration commands, so the command route could not be exercised headless and its boundary could not be tested.

A prompt hook was rejected because the host documents it as unsafe for long or non-idempotent work.

The tool entry works from any client and is covered by the live test. Accepted cost: the calling model relays the report and may reword it (observed both verbatim and reworded). Open: whether a later host routes commands from `run`; not relied upon.

### The review runs in a child session restricted three ways

Session permission rules deny everything except `read`, `glob`, `grep`; a `tool.execute.before` hook rejects any other tool in a review session; a `shell.create.before` hook rejects shell commands while any review runs (the shell event carries no session ID).

Evidence status: the guard decision is unit-tested; the session rules were observed denying a read outside the workspace; a denied write or shell call inside the review has never been observed because the reviewer never attempted one, and the child's tool parts are not exposed in the caller's event stream. The shell guard has no unit test.

### Guarantees are mechanical where a model could skip them

Added comment lines are derived from the patch by code, listed to the reviewer as facts, and any the report does not cite are appended to it. Reason: with a prompt-only rule the model reported the comment in some runs and skipped it in others.

### Selection is one entry per path

A path with staged and unstaged edits becomes one entry diffed against `HEAD` with status `both`. A detected rename becomes two entries, the old path as deleted and the new path as added. Binary, oversized and unreadable inputs are listed as excluded with a reason instead of aborting the review.

### Persistence is deferred

A one-shot review keeps progress in memory. Resumable and parallel runs will use an existing local Redis endpoint, optional, never installed or started by the plugin; a lease expires on worker death while completed findings are kept, a late worker's write is rejected, and resume is allowed only when the reviewed source is unchanged, including unchanged files that supplied evidence. No storage exists in this change.

### Quality is judged on paired revisions

The reviewer is evaluated with the same neutral request on a faulty and a corrected revision; both runs must load the same instructions, skills, plugins and tools; the checker is validated against a known-good and a known-bad result first. A file count is not evidence that a handoff was followed or a defect found.

## Risks / Trade-offs

- Review quality is unmeasured; one live pass is one observation. The first paired runs (2026-11-27, glm-5.3-flash) found the cache-key defect on both faulty runs and repeated it on neither fixed run, but produced 3-9 findings on the nine-line fixture, so finding counts carry heavy noise and must not be read as quality. The child review session does not inherit the CLI `--model`; the evaluation runner pins the model in the reviewed checkout's configuration or the child falls back to the host's free models.
- Comment detection sees line-start comments in patches only.
- The caller model relays the report.

## Open Questions

- Whether a later host version routes commands from `run`, which would allow returning the report without a relay.
- How to observe the child's tool attempts directly, so a denial can be asserted on every run.
- One live run of the host CLI did not exit after its events completed; the cause is not located. Five targeted runs (the timeout path forced with an 8-second limit, the repair turn forced on) could not reproduce it. The live test harness now kills the spawned `opencode` child when the test times out and waits for its exit before cleanup.
