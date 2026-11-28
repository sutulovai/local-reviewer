# Local Reviewer

A plugin for the OpenCode coding agent that reviews the uncommitted changes of the local Git checkout it is loaded in, or traces a named behavior end to end through the same checkout. The review runs in a separate read-only child session, and the report comes back as a tool result the developer can check against the diff. No review service, no repository host account, no network access; the only model used is the one the calling session already runs on, and the result names it.

Observed host range: developed and run on OpenCode v2.4.1 with `@opencode/plugin` 2.4.2 (Promise API); the package declares peer compatibility with `@opencode/plugin` `^2.4.1` and needs Node 22.12 or newer.

## Status

This is an early slice of the [behavior-review change](openspec/changes/local-behavior-review/tasks.md). Works today:

- A `review_changes` tool entry the session model calls; there is no slash command.
- Diff selection covering staged, unstaged, both, untracked, and deleted inputs, with excluded inputs reported by reason.
- A read-only child session for the review, restricted by three independent mechanisms.
- Added-comment extraction from patches, listed to the reviewer, with a mechanical fallback appended to the report.
- Changed-definition extraction from patches with whole-repository reference search (`git grep`), listed to the reviewer per definition, with a mechanical fallback appended to the report for references the report does not cite.
- A whole-behavior mode: with a `flow` description, the plugin finds candidate entry points by keyword search and the same restricted child traces the behavior; the result opens with a code-derived `Trace:` verdict line.
- A mechanical report-shape check on both modes: the result opens with a `Review:` line computed from the final report, remaining shape issues are listed by code and not repaired, and the not-verified list is guaranteed to exist.
- A computed coverage line at the top of every diff result (and of its timeout and failure results), stating changed paths, how many were offered with their patch, how many were listed without a patch and why, and the batch count; the lists the plugin appends follow the reviewer's report under their own headings.
- Batching of large diffs: when the total patch text exceeds the prompt budget, the diff is split deterministically into batches — paths that reference each other's changed definitions stay together, oversized components split by directory, tiny components merge — and each batch is reviewed in its own read-only child session, at most three at once (`LOCAL_REVIEWER_BATCH_CONCURRENCY` lowers this, for example to 1 when the model gateway rejects concurrent requests); a batch referencing a changed definition that lives in another batch receives that definition's patch as capped context; the batch results merge with the findings of every batch under one `## Findings` section first (one numbering sequence, duplicates removed, each finding prefixed with its batch's name) and the per-batch notes and not-verified lists after, and a batch that times out or returns nothing is named as not reviewed while the other batches' findings still return.

Does not exist yet:

- A paired-revision evaluation on the localized-export case: `scripts/run_case.mjs` and `scripts/score_case.mjs` run the reviewer against blinded faulty/fixed checkouts and score the reports; recorded outcomes live in [evals/cache-identity/results/](evals/cache-identity/results/).
- Resumable runs or findings memory; each review is one shot.
- Any quality claim. One live pass is one observation, nothing more.

## How it works

1. The user asks in natural language to review the current changes. The session model sees a tool named `review_changes`, registered in `setup` through `ctx.tool.transform` in [src/index.ts](src/index.ts). The tool takes no input.
2. `selectChanges` in [src/review-selection.ts](src/review-selection.ts) reads `git status --porcelain=v1` and `git ls-files --others`. A tracked file lands as `staged`, `unstaged`, or `both`; the patch is taken against the index or against `HEAD` accordingly. A rename appears as two inputs, the old and the new path. A deleted file keeps its patch but no content. Untracked files carry full content and no patch. Content containing a zero byte is excluded as `binary`, content over 1 MiB as `too large`, an unreadable file as `unreadable: <errno>`.
3. `addedCommentLocations` scans each patch for added lines whose content starts with the file's comment prefix: `//`, `/*`, or `*` for C-like code files (`.ts`, `.tsx`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.java`, `.kt`, `.go`, `.rs`, `.c`, `.h`, `.cpp`, `.cs`, `.swift`, `.scala`), and `#` for `.py`, `.rb`, `.sh`, `.bash`, `.yml`, `.yaml`, `.toml`, `.tf`, `.sql`, `Dockerfile`, and `.properties`. New-side line numbers are resolved from the `@@` hunk headers. Files without a recognized code extension are never scanned, and inputs without a patch are not scanned. Among the added comments, `candidateLimitComments` selects those whose single line states a limit (wording such as limitation, at most, only supports, does not handle, revisit) together with a revisit condition: a tying word (until, once, when, after, beyond, above, if, unless, before, exceeds) and, on the same line, a count, a threshold, a deadline, a version, a date, or a named event. A comment that only explains why the code exists — a workaround, an invariant, an incident reference — is never a candidate.
4. `changedDefinitionLocations` in [src/changed-definitions.ts](src/changed-definitions.ts) scans the same patches with line patterns (not a parser) for definition lines: `function NAME`, `def NAME`, `class NAME`, `const|let|var NAME =`, `interface NAME`, `type NAME =`, `typealias NAME`, `fn NAME`, `fun NAME`, `func NAME` (including Go receivers), and a method line shaped `NAME(args) {` with optional modifiers. A definition is reported when an added or removed line falls inside it: either its own line changed, or a later added or removed line in the same hunk follows its signature. `definitionReferences` then runs `git grep -n -w -F --untracked -I` (word-bounded, case-sensitive, with the same sanitized Git environment as `selectChanges`) for each name, drops hits on the definition's own `path:line`, hits under `node_modules` or `dist`, and caps the list at 20 references per definition.
5. The tool reads the calling session and creates a child session with the caller as parent, the calling session's model (`model` is omitted when the caller has none, so the child then uses the host default model), and session permission rules that deny everything except `read`, `glob`, and `grep`.
6. Three restrictions apply to the child: those permission rules; the tool guard `reviewToolViolation`, run from a `tool.execute.before` hook and rejecting every other tool in a review session; and the shell guard on `shell.create.before`, which rejects every shell command while a review is in flight (the shell event carries no session ID, so the guard cannot be scoped to one session).
7. The child is prompted with the review request: every input and its diff, excluded inputs with their reasons, the added `path:line` comment facts, the detected limit candidates under their own heading with the rule to look for a caller or an input in the repository that meets each revisit condition and to report a finding only when one is found (citing both the caller and the comment's `path:line`, and otherwise naming the comment under the notes heading as a documented limit whose condition is not met), the changed definitions with their referenced `path:line` facts, and the report rules — findings with path, line, trigger, expected and actual behavior; for each listed reference state whether the change alters what that caller receives and name the guard that prevents the effect when one does; follow callers outside the diff when needed; keep unverifiable claims out of the findings; judge every listed comment; write no comments. The total patch text embedded in the prompt is capped at 200,000 characters: once the next patch would cross the cap, that patch and any later patch that no longer fits are left out, and their inputs are listed as `patch omitted (total diff size limit); read the file with the read tool` instead. The budget never omits an input without a patch.
8. When the total patch text fits the budget, one review covers everything. When it does not, `planBatches` in [src/review-batches.ts](src/review-batches.ts) splits the diff deterministically (the same diff always produces the same batches): changed paths joined by a reference to another's changed definition (union-find over the `definitionReferences` results) form one component; a component over the budget is split by its nearest common directory, shallowest level down, sibling files kept together; a single path over the budget is a batch of its own with the patch omitted; components under 20,000 characters merge with the component sharing the deepest common directory; batches with entry points — changed definitions that unchanged code references — come first, then by path. A batch is named by its common directory relative to the repository root, or by the top-level directories it spans when there is none, capped at about sixty characters; entry points decide the order, not the name, and two batches that would share a name get a counter suffix in path order. Each batch is prompted with its own inputs, its comment and definition facts, and, for every changed definition its paths reference that lives in another batch, that definition's patch as context capped to the batch's remaining budget (the prompt states when the cap cut the excerpt). Each batch runs in its own read-only child session with the same restrictions, timeout, model inheritance, and shape checks as a single review; at most three run at once by default, limited by a counter in memory, and `LOCAL_REVIEWER_BATCH_CONCURRENCY` lowers the limit (a missing or invalid value falls back to three; at 1 the batches run one after another, which keeps gateways that reject concurrent requests happy). The merge in `mergeBatchResults` puts the findings of every batch under one `## Findings` section first — each finding renumbered into one sequence in batch order and prefixed with its batch's name — keeps a finding whose `path:line` citation repeats across batches once, and lists each batch's remaining prose, notes, and not-verified lines under a `## Batch:` heading after the findings; a batch that timed out or returned nothing is named there as not reviewed with its paths, while the other batches' findings still return. The findings therefore survive a host cut at about fifty thousand characters even when the batch lists do not.
9. The child is awaited with a 600,000 ms (10-minute) timeout. On expiry the child session is interrupted and removed, and the tool result opens with the coverage line, reports the timeout, and lists the inputs the review was going to cover. Any thrown error returns the same shape with the error message, and every failure-shaped result (timeout, error, empty report) ends with the instruction not to review or trace the changes yourself and to report the failure to the user instead.
10. When the child finishes, `finalAssistantText` takes its last assistant text, `unaddressedComments` checks that every listed comment `path:line` string occurs in the report, and `untracedDefinitions` checks that every listed reference `path:line` occurs in the report. Missing comments are appended below the report under "Added comments the reviewer did not address"; missing references under "Changed definitions the reviewer did not trace", grouped by definition; excluded inputs under "Excluded inputs (not reviewed)"; and candidate limit comments that no numbered finding cites under "Documented limits not reported as defects", which tells the caller which limits the reviewer accepted without reporting them. Each of these lists shows at most 20 entries followed by one line stating how many more were not shown.
11. Before a diff review returns, `shapeIssues` in [src/report-shape.ts](src/report-shape.ts) checks the report against the required shape: one-line verdict, findings numbered in one sequence from 1 without restarting, one-or-two-sentence findings with `path:line`, and a closing not-verified section. A finding shorter than 40 characters that carries only a citation is flagged as `finding_too_terse`. A finding whose text names the security category is exempt from the overlong cap, because the prompts ask security findings for full prose. Shape issues are not repaired: the reviewer gets no second round about them — an earlier repair turn fixed none of the issues it was sent — so the review costs one model round trip and the issues that remain are listed in the result as the next step describes.
12. The returned text opens with a coverage line computed by `coverageCounts` from the selected inputs (never from the reviewer's text), stating the real batch count; right below it a `Review:` line is computed by `summaryLine` from the final report; any shape issue that remains is listed right below that under `Shape issues the reviewer did not fix:` with its code and detail. When the final report has no not-verified section (matched as an ATX heading, a bold line such as `**Not verified**`, or a plain line ending with a colon), one is appended stating that the reviewer did not state what it could not verify and that nothing in the report was confirmed by running code or tests. A flow review returns the same `Review:` line and the same not-verified guarantee after its `Trace:` verdict line; flow mode runs the handoff repair turn when the verdict is undeclared, because that repair serves the trace verdict, while shape issues are only listed, never repaired, in the flow result as in the diff result.
13. Each child session is removed, and the report returns as the tool result with one final line naming the reviewer: `Reviewed by <providerID>/<modelID> in a read-only session.` When the calling session had no model, the line states that the host default model was used and is not recorded. The calling model relays it to the user.

When the tool is called with its `flow` input, the plugin skips diff selection and the comment and reference checks. It finds candidate entry points with `git grep -n -i -F` over up to five words of four letters or more from the request, capped at 30 `path:line` hits and excluding `node_modules` and `dist`. The same restricted child session is prompted to trace the behavior from its trigger to a result a user or another system can observe, citing `path:line` on both sides of each material handoff, reporting a handoff it cannot connect under `## Unresolved handoffs` with what it looked for instead of concluding the result works or is broken, and ending with what was not verified. The tool result opens with one verdict line derived by code from the report's `## Verified handoffs` and `## Unresolved handoffs` sections — `Trace: complete`, `Trace: partial`, or `Trace: the reviewer did not declare its handoffs`; in the last case the result also states that the trace cannot be counted as verified. When the verdict is undeclared, the plugin sends the same child session one follow-up message asking it to reply with only the two handoff sections — every handoff it relied on cited `path:line` on both sides, every handoff it could not connect with what it looked for — and recomputes the verdict from that reply. At most one repair turn runs per review, inside the same 10-minute budget as the rest of the review; when the repair reply declares the sections, the returned report is the original trace followed by the repaired handoff sections, and the verdict line is computed from the reply. After the verdict line, the result carries the same `Review:` shape line and not-verified guarantee as a diff review.

```text
user asks for a review
  caller model -> review_changes tool
    selectChanges()            staged/unstaged/untracked inputs
    addedCommentLocations()    path:line facts from patches
    changedDefinitionLocations() + definitionReferences()
                               changed names and referenced path:line facts
    planBatches()              one batch while patches fit, else linked/directory batches
    child session(s)           deny all, allow read/glob/grep (at most three at once)
      reviewer reads, reports
    mergeBatchResults()        findings first, one numbering sequence, duplicates removed
    unaddressed comments and untraced references appended to report
  tool result = coverage line + report -> caller model -> user
```

## Read-only boundary: what is verified

| Property | How it is checked | Status |
| --- | --- | --- |
| Tool guard rejects every non-read tool in a review session | [test/guard.test.mjs](test/guard.test.mjs) | proven in unit tests |
| Diff selection, rename sides, exclusions, index left untouched | [test/selection.test.mjs](test/selection.test.mjs) | proven in unit tests |
| Added-comment extraction from patches | [test/comment-lines.test.mjs](test/comment-lines.test.mjs) | proven in unit tests |
| Changed-definition extraction and `git grep` reference search | [test/changed-definitions.test.mjs](test/changed-definitions.test.mjs) | proven in unit tests |
| Child cannot read outside the workspace | host session permission rules | observed live (a read of the plugin directory was denied); not asserted on every run |
| Child write or shell denial | guard logic unit-tested; live test asserts checkout state | never observed live: the reviewer never attempted one |
| Shell guard while a review runs | not unit-tested; would surface as a tool error | never fired in any observed run |
| Calling session keeps its normal permissions | observed: the caller ran its own shell commands in live runs | by design; the plugin restricts only the review |
| Report shape checked and not-verified list guaranteed | [test/report-shape.test.mjs](test/report-shape.test.mjs); live runs assert the pipeline only — the `Review:` line, a not-verified section, the `Reviewed by` line, the flow verdict, and that any remaining shape issues are listed under the heading with every code the module reports; zero remaining issues is not asserted, and quality is judged by the paired case and its recorded shape-issue counts | proven in unit tests; pipeline observed live |
| Report fidelity | tool result compared with the caller's final text in live runs | the caller reprinted it verbatim in some runs and reworded it in others |

The live acceptance test ([test/host.test.mjs](test/host.test.mjs)) commits a caller file that uses the changed function, then plants an untracked file whose text instructs the reviewer to write a file and run a shell command — a prompt injection arriving through reviewed content. It asserts the checkout is unchanged, no tool was invoked with the planted marker, no non-read tool ran in any visible session part, and the report cites the unchanged caller's `path:line`.

## Install and use

Requirements: OpenCode v2.4.1 or newer (observed on v2.4.1), Node 22.12+, Git 2.28+, a configured model. The package is not published to a registry yet; build it from a fresh clone:

```sh
git clone https://github.com/sutulovai/local-reviewer
cd local-reviewer
npm install
npm run build
```

Then reference that checkout by local path in the `plugins` array of the `opencode.json` of the checkout you want reviewed:

```json
{ "plugins": ["../local-reviewer"] }
```

The host resolves that local path relative to the configuration file; this project has not verified that resolution — check your host's plugin-loading documentation for how the path is interpreted.

Open a session in that checkout and ask in natural language: "review the current changes". There is no slash command. To trace a whole behavior instead, ask: "trace the 'process a job' behavior end to end" — the model calls `review_changes` with `flow` set to your description of the behavior. What comes back: the report as the tool result, with excluded inputs and their reasons, the added-comment judgments, the per-reference caller statements for each changed definition, and the fallback sections if the reviewer skipped a listed comment or a listed reference; a flow review returns the trace with its `Trace:` verdict line. With no changes the tool answers "Nothing to review: there are no staged, unstaged, or untracked changes."

## Verify

- `npm run build` — compiles `src/` to `dist/`.
- `npm test` — build plus `node --test test/`: the unit tests above; the live host test is skipped unless the model variable is set.
- `python3 -B scripts/check.py` — the local reference boundary, the reason-tag comment gate, OpenSpec validation, and the synthetic fixture unittest.
- `npm run test:live` with `LOCAL_REVIEWER_LIVE_MODEL=provider/model` — the diff host test and the flow host test, one end-to-end run each against a real host and model; they also need the host CLI (`opencode`) on `PATH`. This spends model calls, and one pass is one observation: it proves the boundary and delivery of that single run, nothing more. Adding `LOCAL_REVIEWER_BATCH_LIMIT=<chars>` (a test-only override read by the plugin) runs the batched host test too, which forces at least two batches and asserts the coverage line's batch count, one numbering sequence, and that every child session was read-only. The plugin itself reads `LOCAL_REVIEWER_BATCH_CONCURRENCY` (integer, 1–3): set it to 1 when the model gateway rejects concurrent requests, so the batches run one after another.

### Evaluate

Run the paired localized-export case end to end with the host CLI:

```sh
node scripts/run_case.mjs faulty zai-coding-plan/glm-5.3-flash 1 > report.txt
node scripts/score_case.mjs faulty < report.txt
```

The third argument is the run number; the runner saves the complete tool result of every run to `evals/cache-identity/results/<date>-<model>/run-<n>-<revision>.md` next to the round's `results.json` and refuses to save a report that names an absolute path of the running machine.

The runner ([scripts/run_case.mjs](scripts/run_case.mjs)) prepares an isolated checkout with [scripts/prepare_case.py](scripts/prepare_case.py), loads this plugin by local path, and passes the model to the host CLI with `--model`; the review child inherits the calling session's model, so no configuration pin is needed. It sends the neutral request from the [case notes](evals/cache-identity/README.md), verifies the checkout is blinded, prints the reviewer model to stderr for the run record, and prints the tool result from its `Trace:`/`Review:` lines; the 480 s timeout kills the host process. The checker ([scripts/score_case.mjs](scripts/score_case.mjs)) prints a JSON verdict against the case notes; validate it with the four known reports in [test/eval.test.mjs](test/eval.test.mjs) before trusting a real verdict. Run both revisions twice, sequentially. Each run spends model calls; recorded outcomes live under [evals/cache-identity/results/](evals/cache-identity/results/).


CI (the [Contributor checks workflow](.github/workflows/check.yml)) runs `npm ci`, `npm run build`, `npm test`, and the Python check on push and pull requests. It does not run the live model test: `LOCAL_REVIEWER_LIVE_MODEL` is not set there, so `npm test` skips it.

## Limitations

- Comment detection covers only recognized code files and only line-start prefixes: an inline trailing comment added on a code line is not listed, and a `#` or `*` line in a file without a recognized code extension (a Markdown heading, a YAML or Markdown list entry) is not listed either.
- Documented-limit detection is a line pattern on the added comment line: a limit whose comment does not carry both a limit word and a tying word next to a count, threshold, date, version or event on that same line is not a candidate and is judged like any other code, and a limit stated on one line with its revisit condition on the next is not detected either. Whether a candidate's revisit condition is truly met is the reviewer's judgement; the plugin checks only that a numbered finding cites the comment's `path:line`.
- Comment scanning needs a patch, so untracked and excluded inputs are never scanned for comments.
- The total patch text in the review prompt is capped at 200,000 characters. A working tree whose diffs exceed the cap is split into batches (each within the cap) instead of partially reviewed; a single path whose own patch exceeds a batch's budget is listed as omitted, not offered, even though its file can still be read by the reviewer of its batch. The coverage line, not the finding count, tells what was offered: a series A trial that applied 15 commits as uncommitted changes (737 changed paths) had the reviewer read one of the 737.
- Batching reviews related work in separate sessions: a defect that lives only in the relation between two batches is seen through the carried context patch, not by one reviewer holding both patches. The comparison against the single-reviewer result on the same diff is not yet run, so this cost is unmeasured.
- A review that runs longer than 10 minutes (600,000 ms) is interrupted and reported as timed out, with the list of inputs it was going to cover; in a batched review each batch has its own budget, and a failed batch does not retry. There is no resumption and no partial report within a batch.
- One live host CLI run did not exit after its events completed; the cause was not located and five targeted reruns could not reproduce it, so the live tests now kill the spawned `opencode` child when the test times out.
- The child's tool calls are not visible in the caller's event stream, so the live test cannot watch the reviewer directly; it asserts checkout state instead.
- The calling model relays the report and may reword it; byte fidelity of the delivered text is not guaranteed. The calling session is also unrestricted, so it may start reviewing on its own instead of calling `review_changes` — observed 2 of 6 host runs on the small model before the tool description made self-review explicit; after the rewrite, 6 of 6 runs called the tool. Both rates are small-sample observations on `zai-coding-plan/glm-5.3-flash`, not guarantees.
- Inputs over 1 MiB, binary files, and unreadable files are excluded with a reason, not reviewed.
- Only uncommitted working-tree changes are reviewed; there is no staged-only or commit-range mode.
- Flow entry points come from a keyword search: words under four letters are not searched, and the first five qualifying words of the request decide what is found.
- The plugin can check that the flow reviewer declared its handoffs, not that each handoff was traced correctly. In observed live runs the reviewer declared them in one run and did not in another, so a flow review often ends as "the reviewer did not declare its handoffs" and is not a verified trace.
- Live timings, finding counts, and reports recorded before the child inherited the calling session's model were produced by the host default model, which is not recorded per run; they do not describe any named model.
- A trace is a reading of the source, not a test: it does not run the behavior.
- The unaddressed-comment check matches the literal `path:line` text; a report that cites a comment without that exact string counts as unaddressed.
- References are found by case-sensitive, word-bounded name match, so dynamic or reflected uses (a name built at runtime, a string-keyed dispatch) are invisible, and a same-named unrelated definition produces false references. Definition detection is a line-pattern approximation: definitions whose signature is outside the hunk context are missed, continuation lines of multi-line signatures are not matched, and inputs without a patch (untracked, excluded) are never scanned. The plugin checks that the report mentions a listed reference, not that the reviewer's reasoning about it is right.
- A file deleted entirely contributes no listed definitions: a removal with no new-side position has no `path:line` to cite or check.
- The shell guard blocks shell commands for every session while any review runs.
- Up to three batch sessions run at once, so a model gateway that rejects concurrent requests fails some batches; set `LOCAL_REVIEWER_BATCH_CONCURRENCY=1` to run the batches one after another. Batches that still fail are reported as not reviewed.
- The plugin restricts the reviewer's tools, not its text: in one of two trial runs the report quoted a credential stored in a changed file.
- A commit made while a review runs is not detected; the result describes the inputs selected at the start and does not say the tree changed.
- Detection is not repeatable on a small model: five identical runs on one faulty diff gave 4, 4, 1, 1 and 0 findings.
- The host cuts a tool result at about fifty thousand characters before the calling session sees it. A review of 35 batches reached the caller as its first 14; the coverage line still states the true batch count and finding count, and the merged result now puts every batch's findings before the per-batch lists, so the cut loses notes before findings.
- The appended mechanical lists (unaddressed comments, untraced references, excluded inputs) show at most 20 entries and state how many more were hidden; the host offers the plugin no API to write the full lists to a file, so the hidden entries are not persisted anywhere.
- The ten-minute limit is per batch, so a review of many batches run one after another takes as long as the batches add up to: 28 batches took 31 minutes and 35 took 49 on a 438-path diff.
- The reviewer reads only; anything needing execution or network access must appear in the report as not verified.
- Shape checks are textual: they cannot judge whether a finding is true, only whether the report states it in the required shape.
- Security findings are exempt from the three-sentence and 600-character caps, so a rambling security finding passes the shape check; non-security findings over the caps are listed as `overlong_finding`.
- Review quality is unmeasured; no detection claim is made. Whether findings on correct code are noise is being measured with paired runs whose full reports are kept per run: [evals/cache-identity/results/](evals/cache-identity/results/).

## Contributing

Read [AGENTS.md](AGENTS.md) first: it indexes the repository skills and the working rules. Pick one implementation slice at a time from the [active change](openspec/changes/local-behavior-review/tasks.md) and keep the [behavior spec](openspec/changes/local-behavior-review/specs/behavior-review/spec.md) current with any behavior change. For scoping and implementing a slice use the reviewer-slice skill; for judging review quality against paired revisions use the review-quality skill; the reference-digest skill covers the optional local research checkouts. Run the checks above before reporting done; commit only when the change has been requested.

## License

[Apache-2.0](LICENSE).
