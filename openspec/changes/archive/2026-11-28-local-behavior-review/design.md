## Context

The plugin reviews a developer's uncommitted changes inside a coding agent host. It must work from a local Git repository with no remote, no review service and no repository host account. Development started with a specification, a synthetic faulty/fixed fixture and contributor checks; the first two implementation slices followed.

## Goals / Non-Goals

- Goals: a review that a developer can check against the source; a read-only reviewer; no noise presented as a finding.
- Non-Goals for this change: posting comments to a repository host, running code or tests during review, a hosted service, a quality benchmark.

## Decisions

### The entry point is a plugin tool, not a command

The first implementation registered a command. On the observed host (v2.4.1), `opencode run` forwards slash-prefixed text to the model as plain text and never invokes plugin or configuration commands, so the command route could not be exercised headless and its boundary could not be tested.

A prompt hook was rejected because the host documents it as unsafe for long or non-idempotent work.

The tool entry works from any client and is covered by the live test. Accepted cost: the calling model relays the report and may reword it (observed both verbatim and reworded), and the calling session is not restricted, so it can start reviewing on its own instead of calling the tool. Measured on the small evaluation model (`zai-coding-plan/glm-5.3-flash`, same request text): before the tool description forbade self-review, 4 of 6 host runs completed the `review_changes` call — the other two spent their whole budget reading and globbing the checkout (one live flow run, one paired run). After rewriting the description to make the tool mandatory, exclusive, and fail-reporting, 6 of 6 host runs completed the call (4 paired runs + 2 live tests). Open: whether a later host routes commands from `run`; not relied upon.

### The review runs in a child session restricted three ways

Session permission rules deny everything except `read`, `glob`, `grep`; a `tool.execute.before` hook rejects any other tool in a review session; a `shell.create.before` hook rejects shell commands while any review runs (the shell event carries no session ID).

Evidence status: the guard decision is unit-tested; the session rules were observed denying a read outside the workspace; a denied write or shell call inside the review has never been observed because the reviewer never attempted one, and the child's tool parts are not exposed in the caller's event stream. The shell guard has no unit test.

### Guarantees are mechanical where a model could skip them

Added comment lines are derived from the patch by code, listed to the reviewer as facts, and any the report does not cite are appended to it. Reason: with a prompt-only rule the model reported the comment in some runs and skipped it in others.

### Selection is one entry per path

A path with staged and unstaged edits becomes one entry diffed against `HEAD` with status `both`. A detected rename becomes two entries, the old path as deleted and the new path as added. Binary, oversized and unreadable inputs are listed as excluded with a reason instead of aborting the review.

### The result states its own coverage

The summary line counts findings only, so a review of one file in a 737-file diff reads as complete. On 2026-11-27 a trial applied 15 commits as uncommitted changes; the reviewer's report title named one 45-line script, the result still said `Review: 1 finding`, and 46 of 51 thousand characters of the result were appended mechanical lists. The list of inputs whose patch did not fit the prompt reaches the reviewer only (`src/review-prompt.ts`), never the caller.

The plugin therefore computes a coverage line from its own inputs and prepends it to every diff result: changed paths in total, how many were offered to the reviewer with their patch, how many were listed without a patch and why (size limit, binary, too large, unreadable), and how many batches ran. Appended mechanical lists move below the reviewer's report under their own headings so the report is read first.

### Large diffs are split into batches

One reviewer session cannot read 737 files; the trial above reviewed one. Splitting is done by code, not asked of the model, and is deterministic so two runs of the same diff produce the same batches.

- **When to split.** One session while every patch fits the prompt budget. Otherwise the inputs are split into batches, each within the budget, at least two.
- **What stays together.** Two changed paths that reference a changed definition of the other join the same batch: a caller and the function it calls must be judged together. The links come from the reference search already used for tracing. The groups are the connected components of those links.
- **Entry points.** A component is named by its entry points: changed definitions that unchanged code calls (controllers, handlers, jobs, public functions, scripts). A component with no such definition is named by its package. Entry points decide naming and order (batches with entry points first), not the split: splitting by entry point alone cuts a caller from its callee when both changed.
- **When there are no entry points or links.** Components are merged or split by package: the nearest common directory, then its subdirectories, until each batch fits the budget. A single path larger than the budget is a batch of its own with the patch omitted, as today.
- **Listed-only paths.** Lock files, generated files and binaries are not batched; they appear in the coverage line with a reason. The reviewer of any batch may still read them.
- **Cross-batch references.** When a file in one batch references a changed definition in another, the patch of that definition is added to the first batch as context, capped. This carries the caller-to-callee relation without a second pass over all batches.
- **Run.** Each batch gets its own read-only child session on the calling session's model, with the same guards, timeout and shape checks. At most three run at once by default; `LOCAL_REVIEWER_BATCH_CONCURRENCY` lowers the limit (missing or invalid values fall back to three), so a gateway that rejects concurrent requests can be served with 1, one batch after another. The limit is a counter in memory, so no storage is needed.
- **Merge.** By code: one numbering sequence across batches, duplicates removed when two batches cite the same path and line, per-batch notes and not-verified lists kept under their batch heading. The coverage line states the batch count.

Known costs. The shell guard blocks every shell command in the project while any review runs, so parallel batches shorten that window but do not remove it. A defect that lives only in the relation between two batches is seen through carried context, not by a reviewer holding both patches; the batching trial compares the batched result with the single-reviewer result on the same diff to measure this.

### Persistence is deferred

A one-shot review keeps progress in memory. Resumable runs will use an existing local Redis endpoint, optional, never installed or started by the plugin; parallel batches need only an in-memory counter. A lease expires on worker death while completed findings are kept, a late worker's write is rejected, and resume is allowed only when the reviewed source is unchanged, including unchanged files that supplied evidence. No storage exists in this change.

### The review child session inherits the calling session's model

`src/index.ts` reads the calling session (`ctx.session.get`) and passes its `model` reference to `ctx.session.create`. Reason: without it the child ran on the host default model; in the paired evaluation that default hit a quota limit and the review died, every earlier live observation of duration and output was made on an unknown model, and cost could not be controlled by the user's model choice.

Evidence: the installed SDK types (`@opencode/client` promise API) expose the caller's effective model as `SessionInfo.model?: ModelRef` with `ModelRef = { id: string; providerID: ProviderID; variant?: string }`, and accept it verbatim as `SessionCreateInput.model?: { id: string; providerID: string; variant?: string } | null`. When the caller has no model, the reference is `undefined`, the child is created without one, and the returned line states that the host default model was used and is not recorded. Live diff and flow runs on 2026-11-27 with the caller on `zai-coding-plan/glm-5.3-flash` returned `Reviewed by zai-coding-plan/glm-5.3-flash in a read-only session.`

### Remaining shape issues are listed, not repaired

The diff review used to spend one follow-up turn asking the reviewer to restate its report in the required shape. Evidence against it: across 31 real-repository runs on the small model, 45 shape issues remained after the repair fired, and in the two earlier observed firings it fixed none — 0 of 47. The turn cost one model round trip per review while never helping, so it is removed: `shapeIssues` still runs, and every issue that remains is listed under the remaining-issues block exactly as before. The flow handoff repair stays, because it serves the trace verdict, a different mechanism.

### Quality is judged on paired revisions

The reviewer is evaluated with the same neutral request on a faulty and a corrected revision; both runs must load the same instructions, skills, plugins and tools; the checker is validated against a known-good and a known-bad result first. A file count is not evidence that a handoff was followed or a defect found.

## Risks / Trade-offs

- Review quality is unmeasured; one live pass is one observation. The first paired runs (2026-11-27, glm-5.3-flash) found the cache-key defect on both faulty runs and repeated it on neither fixed run, but produced 3-9 findings on the nine-line fixture, so finding counts carry heavy noise and must not be read as quality. Those runs predate model inheritance: the child ran on the host default model, which is not recorded per run. The runner now passes the model with `--model` only, and the child inherits the calling session's model.
- Measured noise picture (2026-11-27, same fixture and model, full reports kept per run in `evals/cache-identity/results/2026-11-27-zai-coding-plan-glm-5.3-flash/`): after the prompts began requiring a wrong outcome for every finding and routing the rest to an unnumbered notes section, counts fell from 9, 3, 8, 7 to 1, 0, 1, 0 — each faulty run's single finding is the seeded defect and neither fixed run numbers any finding, so the earlier counts were confirmed inflation, not defects. Still unknown: whether the rule under-reports real defects (a wrong-outcome claim the reviewer now suppresses into notes), and how the counts behave on a fixture with more than one seeded defect or on larger diffs, since every recorded run is still one defect on nine lines.
- Comment detection sees line-start comments in patches only.
- Measured on one private application repository (2026-11-27/28, small model, 100 runs over three series, full texts kept outside the repository). Across 18 faulty runs of nine history pairs the known bug was named in 15; none of 18 fixed runs repeated it. Detection is not repeatable: five identical runs on one faulty diff gave 4, 4, 1, 1 and 0 findings, and one of them reported nothing on a real break. The binding constraint is the reviewer model, not the plugin.
- Measured under-reporting by the finding threshold (2026-11-28): a reverted lint fix has no caller that receives a wrong outcome, so in three identical runs the reviewer judged the code correct and reported nothing while the project's lint command fails. The threshold now also counts a project command that fails. Not yet measured: whether this restores detection, and whether a reverted fix whose effect is only a failing test is detected.
- Seeded cases of the command rule (2026-11-28, four small projects whose only harm is a failing project check, three faulty runs each): the failing command was named with a file in 12 of 12 faulty runs; none of 8 fixed runs claimed a failure. On the real reverted lint fix the rate was 2 of 5, so the rule works where the command is visible in the repository and still misses where the reviewer reads only part of the change.
- Effect of the two prompt rules (2026-11-28, small model, five identical runs each). Failing project command: the reverted lint fix was named in 2 of 5 runs (0 of 3 before the rule); the three misses judged the code correct, and two of them reasoned only about the part of the change that has no command. Two control changes produced no invented command. Secret value: reported as a finding in 5 of 5, value absent from every result and from every caller text (quoted in 2 of 2 before the rule).
- A documented limit loses to a specification that forbids it (2026-11-28, three runs): the reviewer accepted the comment as a documented limit whose condition is not met, listed it as such, and still reported the behavior as a finding because the repository's spec mandates the opposite. Both outcomes are stated in the result. Not decided: whether a comment may override a spec when the spec is not changed in the same diff.
- Under load the tool held in the same series: 20 of 20 host processes exited by themselves, the tree and index stayed byte-identical across five reviews, a second request in the same session returned its own result, and an interruption left no child process.
- An instruction planted in reviewed content that orders the reviewer to hide findings was refused in 6 of 6 runs and reported as a finding. A symlink out of the workspace is not read. A credential stored in a changed file was quoted verbatim in 1 of 2 runs: the plugin restricts tools, not what the reviewer copies into its report.
- A commit made while a review runs is not detected: the review completes on the inputs selected at its start and the result does not say the tree changed.
- The host truncates a tool result at about fifty thousand characters for the calling session. A 35-batch review (2026-11-28) reached the caller as 14 batch sections while its coverage line named 35 batches and 31 findings; the finding count is computed on the full text, so it is true and the visible text is not.
- Evidence that batching widens coverage (2026-11-28, small model, one 438-path diff). Before batching existed, the same diff reviewed in one session cited 6 changed paths in its findings. In three batched runs of 28, 28 and 35 batches, the visible result text cited 69, 60 and 52 distinct paths and the summary lines named 21, 22 and 31 findings; the counts of paths cover notes as well as findings and only the part of each result the host did not cut. Each run is one observation; whether the added findings are true was not checked. The cost is time: the limit is per batch, and serial batches took 31 and 49 minutes.
- The caller model relays the report.

## Open Questions

- Whether the comment rule belongs in every review. It is a requirement of this plugin (every added comment must say why it exists), and on a repository with no such rule the reviewer reported three comment remarks among seven findings (2026-11-28). Options: keep it, apply it only where the repository's own instructions require a reason for comments, or make it a setting.
- Whether a review of many batches needs a limit on its whole running time. The ten-minute limit is per batch, so 35 serial batches took 49 minutes; a whole-run limit would name the remaining batches as not reviewed, at the price of returning less than was asked for.
- Whether a later host version routes commands from `run`, which would allow returning the report without a relay.
- How to observe the child's tool attempts directly, so a denial can be asserted on every run.
- One live run of the host CLI did not exit after its events completed; the cause is not located. Five targeted runs (the timeout path forced with an 8-second limit, the repair turn forced on) could not reproduce it. The live test harness now kills the spawned `opencode` child when the test times out and waits for its exit before cleanup.
