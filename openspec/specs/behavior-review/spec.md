# behavior-review Specification

## Purpose
Define a local plugin that reviews uncommitted changes or traces a named behavior in a separate read-only session, states its own coverage, and records what it could not verify, without any infrastructure.

## Requirements

### Requirement: Review a local checkout
The plugin SHALL review source without modifying the reviewed worktree or requiring another review tool, an SCM account, or a separately deployed review service. It MAY use the host's configured model.

#### Scenario: Local-only repository
- **WHEN** a developer requests a review in a Git checkout with no remote configured
- **THEN** the plugin can review local code and return findings and coverage directly to the developer.

#### Scenario: Plugin-side Git reads use a fixed fail-closed policy
- **WHEN** the plugin invokes Git against the reviewed checkout
- **THEN** it runs a fixed constrained invocation policy that disables repository-local influence on read paths such as external diff, textconv, and fsmonitor
- **AND** the plugin refuses to start a review when a required constraint cannot be enforced.

#### Scenario: The support boundary is developer-controlled checkouts
- **WHEN** the documentation states which repositories the plugin supports
- **THEN** it states that only developer-controlled local checkouts are supported
- **AND** it states that the plugin-side Git constraints are not a sandbox for hostile repositories.

### Requirement: Review the current diff in context
The plugin SHALL account for staged, unstaged, and non-ignored untracked changes. It SHALL follow relevant callers, consumers, contracts, or tests beyond the diff when needed to establish impact. A diff finding SHALL identify what the change introduced, removed, or exposed. When the plan needs more than five batches and no count is given, the plugin SHALL return a question instead of reviewing. A given count SHALL select that many batches in planned order and name the rest not reviewed.

#### Scenario: An unchanged caller relies on removed behavior
- **WHEN** a patch removes a fallback and an unchanged caller still passes the input that needed it
- **THEN** the reviewer identifies the changed decision, cites the caller, and explains the before-and-after outcome.

#### Scenario: The patches do not fit one review
- **WHEN** the total size of the patches exceeds what one review can be given
- **THEN** the change is split into batches, each within that size
- **AND** two changed paths that reference each other's changed definitions are placed in the same batch
- **AND** each batch is reviewed in its own read-only child session, at most three running at once
- **AND** the result carries one numbering sequence across all batches with duplicates removed.

#### Scenario: A single batch obeys the configured size limit
- **WHEN** one batch is planned and a patch exceeds the configured batch size limit
- **THEN** the single review's prompt omits that patch and directs the reviewer to read the file
- **AND** the coverage line and the result name the path as omitted by the size limit, from the same omission set that planned the batches.

#### Scenario: A gateway accepts one request at a time
- **WHEN** the batch concurrency limit is set to 1
- **THEN** the batches are reviewed one after another instead of concurrently.

#### Scenario: A caller and the definition it calls changed in different batches
- **WHEN** a file in one batch references a changed definition whose file is in another batch
- **THEN** the first batch's review is given that definition's patch as context.

#### Scenario: Changed paths share no links
- **WHEN** no changed path references another's changed definitions
- **THEN** batches are formed by directory, nearest common directory first, until each batch fits the size limit.

#### Scenario: A batch fails
- **WHEN** one batch times out or ends without a report
- **THEN** the result names that batch and its paths as not reviewed, and the findings of the other batches are still returned.

#### Scenario: A batch reply without a usable verdict is not a clean bill
- **WHEN** a batch reply numbers no findings and does not carry the exact affirmative no-findings line the prompt mandates, backed by a "Not verified" section
- **THEN** that batch is recorded as failed, not completed, and its reply text is preserved under its batch as the reason
- **AND** the merged result never claims no defects from that reply, while findings from other batches are still returned.
- **AND** when every batch fails, the result opens with a failure head and still discloses each failed batch's preserved reason and the dispatch counts.

#### Scenario: Findings of all batches precede the batch lists
- **WHEN** the batch results are merged into one result
- **THEN** every batch's findings appear under one findings section that precedes every per-batch notes and not-verified list.

#### Scenario: A long plan asks before it reviews
- **WHEN** the planned diff needs more than five batches and no batch count is given
- **THEN** the plugin reviews nothing and returns the coverage line first, the number of batches, their names, a worst-case time estimate, and one question asking how many batches to review or whether to review all.

#### Scenario: A given count reviews that many batches
- **WHEN** the plan needs more than five batches and the caller gives a number of batches
- **THEN** the first that many batches are reviewed in planned order
- **AND** every remaining batch is named as not reviewed with its paths.

#### Scenario: All batches on request
- **WHEN** the caller gives "all" as the batch count
- **THEN** every planned batch is reviewed.

#### Scenario: A short plan ignores the count
- **WHEN** the plan needs five batches or fewer
- **THEN** the review runs as it would without the batch input.

#### Scenario: An unattended session answers the question itself
- **WHEN** the result asks how many batches to review and no user can answer because the session runs unattended
- **THEN** the calling session calls the tool again with `batches` set to "all"
- **AND** its reply states that it chose "all" for that reason.

#### Scenario: Invalid batch and concurrency overrides are refused
- **WHEN** a batch count or concurrency override parses to a non-positive or non-integer value
- **THEN** the tool exposes the invalid configuration to the caller, naming the option and what actually happens, instead of silently substituting a valid default
- **AND** a missing value uses the documented default.

#### Scenario: Selection anchors on the repository top level
- **WHEN** the plugin runs from a subdirectory of the reviewed repository
- **THEN** staged, unstaged, and untracked selection, searches, command lookup, and instruction lookup resolve the repository's top level once and use it, not the subdirectory.

#### Scenario: Raw Git names pass through unchanged
- **WHEN** Git reports a changed name containing quotes, spaces, or other special characters
- **THEN** the selected path is exactly the reported name
- **AND** a rename keeps its source and destination as distinct sides of one change.

#### Scenario: A staged edit and a worktree edit on one file both reach the reviewer
- **WHEN** one file holds a staged change and a different worktree change whose net diff against HEAD is empty
- **THEN** the reviewer receives both the staged change and the worktree change, each labeled with its side
- **AND** neither the empty net diff nor either single side erases the other.

#### Scenario: Selection works before the first commit
- **WHEN** the repository has no commit yet and holds a staged-only file, a staged deletion, a rename, and a worktree edit
- **THEN** selection reports each of them without assuming a commit exists.

#### Scenario: A staged-only line is not presented as current worktree evidence
- **WHEN** a patch is labeled as staged-only
- **THEN** line coordinates taken from it are tied to that side and are not presented as current worktree lines.

#### Scenario: An untracked path is read or disclosed unread
- **WHEN** a changed untracked path is listed without a patch
- **THEN** the review prompt instructs the reviewer to read the file or to state under the not-verified heading that it did not read it
- **AND** the coverage counts still list the path as offered without a patch, never as a patch offered or as read.

#### Scenario: Different defects at one location are both preserved
- **WHEN** two batches report different defects that cite the same `path:line`
- **THEN** both findings appear in the merged result
- **AND** only findings with equivalent normalized text and the same evidence collapse into one.

#### Scenario: The merged verdict reflects every batch
- **WHEN** one batch reports no defects and another batch reports a defect
- **THEN** the merged result's verdict reflects the merged findings, not the first batch's.

### Requirement: The result states its coverage

The plugin SHALL compute, from the selected inputs and not from the reviewer's text, a coverage line at the top of every diff result. It SHALL state the number of changed paths, how many were offered with their patch, how many were listed without a patch and for which reason, and the number of batches. Lists the plugin appends SHALL follow the reviewer's report under their own headings.

#### Scenario: One file reviewed in a large diff
- **WHEN** the diff changes 737 paths and the reviewer's report concerns one of them
- **THEN** the first line of the result states that 737 paths changed and how many were offered with their patch
- **AND** the finding count does not appear before that line.

#### Scenario: Everything fits one review
- **WHEN** every patch is offered to one review
- **THEN** the coverage line states that all changed paths were offered and one batch ran.

#### Scenario: An input was not reviewed
- **WHEN** a changed file is excluded or cannot be inspected
- **THEN** the report identifies the file and reason separately from reviewed files.

#### Scenario: Coverage distinguishes what ran from what was planned
- **WHEN** batches are planned, attempted, completed, failed, or deferred
- **THEN** the coverage line and its lists distinguish planned from attempted and attempted from completed, and name each failed, deferred, excluded, or path-only input with its reason.

#### Scenario: A planning question has sent zero patches
- **WHEN** the tool returns the long-review question instead of reviewing
- **THEN** the coverage line states that no patches were sent.

#### Scenario: A selected batch that fails still names the deferred rest
- **WHEN** six batches are planned, one is selected, and the selected child fails
- **THEN** the result states the selected and failed batch and names the five deferred batches with their paths.

#### Scenario: Path-only listings do not count as patches sent
- **WHEN** a review offers one tracked file's patch and lists two untracked files by path only
- **THEN** the coverage line does not count three patches sent.

#### Scenario: An all-excluded diff creates no child
- **WHEN** every selected input is excluded
- **THEN** no child session is created and the result says why nothing was reviewed.

#### Scenario: A failed or empty batch is not labeled completed
- **WHEN** a batch timed out, errored, or returned no report
- **THEN** the result records that batch as failed or empty, not completed.

#### Scenario: Summary precedes truncatable detail
- **WHEN** the result is longer than the host shows
- **THEN** the coverage line, verdict, and findings precede every list the host may truncate.

#### Scenario: A budgeted preflight names its omissions
- **WHEN** the preflight exhausts its approved file, byte, or query budget
- **THEN** the review stops expanding work, names the incomplete coverage explicitly, and never presents the result as complete
- **AND** no repeated full-tree queries or repeated group scans run after the budget is exhausted.

#### Scenario: File and byte budgets precede preflight reads
- **WHEN** the preflight would exceed its approved file-count or aggregate read-byte budget, including reads that classify untracked files
- **THEN** no read beyond the budget starts, the input is listed without content instead, and the omission names the category and the covered count
- **AND** content is not retained when no consumer of the result needs it
- **AND** a result left with no reviewable input after omissions does not report that there are no changes.

### Requirement: Trace references of changed definitions
The plugin SHALL extract the names of functions, types, and variables that a patch defines in recognized code files by line patterns, without a parser, and SHALL find references to each name with a case-sensitive word-bounded search of the repository. The search SHALL cover tracked and untracked source, test, fixture, and configuration files and SHALL skip build output and prose files.

#### Scenario: A reference in prose is excluded by extension
- **WHEN** the same name appears in a `.md`, `.mdx`, `.txt` or `.rst` file and in a source or configuration file
- **THEN** only the source or configuration file is listed.

#### Scenario: A reference outside the tracked change is listed
- **WHEN** an unchanged or untracked file calls a definition the patch adds
- **THEN** the fact list gives that caller's path and line to the reviewer.

#### Scenario: A name mentioned only in prose is no reference
- **WHEN** a changed definition's name appears in a documentation or skill file and in no source or configuration file
- **THEN** the result lists no reference for that definition.

#### Scenario: A search failure is surfaced, not silent
- **WHEN** the reference search ends other than by Git's no-matches exit — a killed process, a buffer-limit error, or another failure with empty stderr
- **THEN** the result states that the search was incomplete instead of listing no references.

#### Scenario: Truncation prioritizes changed-path references and is marked
- **WHEN** more references exist than the displayed cap
- **THEN** references on changed paths keep their display slots, the fact list marks the truncation, and grouping still sees the references beyond the cap.

#### Scenario: A changed caller beyond the display cap still affects grouping
- **WHEN** the twenty-first reference for a definition sits in a changed file
- **THEN** that reference still influences batch grouping even though only twenty references are displayed.

#### Scenario: A generic prose file does not displace the relevant entry point
- **WHEN** a prose-heavy file matches the entry-point keyword search far more times than the relevant source file
- **THEN** the flow's entry-point candidates still include the relevant source entry point.

### Requirement: Judge each reference of a changed definition
The reviewer SHALL state for each listed reference whether the change alters what that caller receives, and when it does not, name the guard or check that prevents the effect. The plugin SHALL append any listed reference that the report does not cite, with its path and line.

#### Scenario: A reference outside the diff is cited
- **WHEN** the change adds a definition and the search finds its caller in an unchanged file
- **THEN** the reviewer states whether that caller's outcome changes and cites both sides of the handoff.

#### Scenario: An uncited reference is appended
- **WHEN** the report never cites a listed reference's `path:line`
- **THEN** the plugin appends that reference to the report as not traced.

#### Scenario: A reference cited inside a line range
- **WHEN** the report cites a listed reference's path followed by a line list that contains the reference's line, alone or inside a range
- **THEN** the plugin counts the reference as cited and appends nothing for it.

### Requirement: Review a whole behavior without a diff
The plugin SHALL accept a named workflow or a source entry point. It SHALL identify the trigger and expected observable result, then trace the handoffs needed to connect them. For each material handoff it SHALL cite source evidence connecting both sides, or mark the handoff unresolved. An open file or a count of files read SHALL NOT establish that a handoff was verified.

#### Scenario: A request is processed asynchronously
- **WHEN** a request enqueues work and a separate consumer persists the result
- **THEN** a complete trace identifies the enqueue site, the matching consumer, and the write that establishes the result.

#### Scenario: The consumer is unavailable
- **WHEN** the reviewer can establish enqueueing but cannot identify the matching consumer
- **THEN** it reports a partial trace ending at enqueueing, names the missing evidence, and does not conclude that persistence works or is broken.

### Requirement: Separate defects from uncertainty
Each reported defect SHALL identify a triggering condition, expected and actual behavior, concrete impact, and source locations supporting the claim. The reviewer SHALL check relevant downstream guards before reporting a defect. Unresolved assumptions SHALL be reported as gaps rather than confirmed defects.

#### Scenario: A downstream guard prevents the suspected failure
- **WHEN** the entry point appears to accept invalid input but a reachable guard rejects it before any incorrect effect
- **THEN** the reviewer does not report that the invalid input reaches persistence.

#### Scenario: The code is correct and could be hardened
- **WHEN** the reviewed change behaves correctly for every caller the reviewer traced, and the reviewer sees a hardening idea, a style remark, or a fact about the code
- **THEN** that item appears under the notes heading and is not numbered as a finding
- **AND** the finding count excludes every numbered item under the notes, handoff, and not-verified headings.

#### Scenario: A command the project defines fails
- **WHEN** the reviewed change makes a command the project defines fail, such as its build, lint, test or migration
- **THEN** the reviewer reports one finding naming the command and the file that makes it fail.

### Requirement: Evaluate detection on paired revisions
Evaluation SHALL use the same neutral review request on a faulty revision and its corrected counterpart. The acceptance record SHALL report whether the defect was found before the fix, whether it was incorrectly repeated after the fix, and which paths remained unresolved.

#### Scenario: Localized document download
- **WHEN** reviewing two isolated revisions with the same request to trace a localized document download
- **THEN** the faulty result passes only if it explains, with source evidence, why a second locale receives the first locale's content
- **AND** the corrected result passes only if it does not attribute that repaired defect to the corrected code.

#### Scenario: An empty or failed report is invalid on either arm
- **WHEN** either arm of a pair returns an empty report or the run failed
- **THEN** that run is recorded as invalid, not as a detection failure or as a pass.

#### Scenario: A detection requires the cause and the wrong outcome together
- **WHEN** a faulty-arm finding states a wrong outcome without the causal claim, or a causal claim without a wrong outcome
- **THEN** the scorer does not count that finding as having found the defect
- **AND** wording that could connect the two but does not is routed to adjudication instead of being scored.

#### Scenario: A doubtful repeat is adjudicated, not passed
- **WHEN** a corrected-arm finding states the seeded causal claim but its wrong-outcome wording is not recognized by the scorer
- **THEN** the run is recorded as adjudication with no pass verdict, for a human to decide
- **AND** findings without the causal claim still leave the corrected arm a valid failed detection, and unverified claims stay outside scoring.

#### Scenario: Missing verification does not fail a correct fixed arm
- **WHEN** the corrected arm does not repeat the defect and separately states it did not verify a related claim
- **THEN** the corrected arm passes and the unverified claim is listed as unresolved.

#### Scenario: Scorer outcome categories are distinct
- **WHEN** the scorer records a run
- **THEN** an invalid run, a failed detection, and a confirmed detection are recorded as different outcomes, and none is counted as another.

#### Scenario: The run record identifies the exact inputs
- **WHEN** an evaluation run is recorded
- **THEN** the record states the exact source revision and its dirty status, the built artifact identity, the model, the request text, the run identifier, the duration, whether the run completed, and the raw report reference.

#### Scenario: A run record never carries machine paths
- **WHEN** a run report or record is written into the repository
- **THEN** it names no machine path.

#### Scenario: A pair is admitted only after the oracle separates it
- **WHEN** a faulty/fixed snapshot pair is prepared
- **THEN** the external oracle runs on both snapshots before the pair is admitted, the faulty snapshot fails for the intended reason, and the fixed snapshot passes.

#### Scenario: No ground truth reaches the reviewed inventory
- **WHEN** the reviewer-visible inventory of a prepared pair is inspected
- **THEN** neither snapshot contains a case catalog, a sibling or current oracle, answer-bearing names, fix history, or ancestor contributor rules, and the campaign fails when ground truth leaks.

#### Scenario: Explicit answers are caught by content, not only by name
- **WHEN** a case file with an ordinary name states the oracle's answer through a narrow answer marker or the case's own failure marker
- **THEN** both the pair gate and the leak check fail admission and name the file and the marker
- **AND** the leak-check gate accepts the case's failure marker as an argument, so the runner's pre-spawn gate scans for the same marker admission scanned for
- **AND** ordinary prose and code without those markers stay admitted, and the record states that paraphrased answers, binary files, and oversized files are not detected.

#### Scenario: A known-broken seeded case stays excluded
- **WHEN** a seeded case's faulty revision holds a real defect so it is not a no-defect refactor
- **THEN** the case is excluded from no-defect scoring until its owner reclassifies or repairs it append-only.

### Requirement: Report unexplained comments added by a diff
The plugin SHALL apply the comment rule only when an instruction file at the reviewed repository's root (`AGENTS.md`, `CLAUDE.md` or `GEMINI.md`) names comments and requires a reason for them. Under that rule the reviewer SHALL report each added comment that does not name why it exists, by path and line. Without such an instruction the plugin SHALL list no comment facts, ask for no comment finding, append no unaddressed list, and state in one line that comments were not judged.

#### Scenario: An added untagged comment is reported
- **WHEN** an instruction file at the reviewed repository's root requires a reason for comments, and a patch adds a comment line that gives no reason for the comment to exist
- **THEN** the reviewer reports a finding citing that comment's path and line.

#### Scenario: An added comment names an invariant
- **WHEN** such an instruction file is present and a patch adds a comment stating a workaround, an external-system constraint, an invariant or an incident reference
- **THEN** the reviewer does not report that comment as a finding.

#### Scenario: The repository sets no rule for comments
- **WHEN** no instruction file at the reviewed repository's root requires a reason for comments
- **THEN** the prompt lists no comment facts and asks for no comment findings, the result appends no list of unaddressed comments, and the result states in one line that comments were not judged because the repository sets no rule.

#### Scenario: An instruction file mentions comments without requiring a reason
- **WHEN** an instruction file at the reviewed repository's root names comments but requires no reason for them
- **THEN** the plugin treats the rule as absent and the result states that comments were not judged.

#### Scenario: Without a comment rule only independently demonstrated behavior findings are reported
- **WHEN** the repository sets no rule for comments
- **THEN** the plugin skips comment grading and appends no comment lists, including no documented-limits list
- **AND** a caller failure or a spec violation the reviewer demonstrates by reading code is reported as a numbered behavior finding, not as a comment finding.

#### Scenario: A combined hunk header is excluded, not misreported
- **WHEN** an unmerged path's patch uses combined hunk headers
- **THEN** the added-comment and changed-definition parsers either report the correct side and line for that hunk or exclude the hunk explicitly
- **AND** a normal hunk immediately before an unsupported one keeps its accurate side and line data.

### Requirement: Search the whole tree before reporting unused code
Before reporting code as unused or dead, the reviewer SHALL search the whole repository for references, including tests, fixtures, configuration, and string or dynamic references.

#### Scenario: A configuration reference keeps the code alive
- **WHEN** a function has no direct call but is referenced by name in a configuration file
- **THEN** the reviewer does not report that function as dead code.

#### Scenario: The search contradicts an unused-code claim
- **WHEN** a numbered finding calls a changed definition unused or dead while the plugin's reference search lists references for that definition
- **THEN** the result appends those references, as `path:line`, against the claim and marks the claim as contradicted.

### Requirement: Do not report a documented limitation as a defect
A comment counts as a documented limitation only when it names both a known limit of the code and the condition under which the code must be revisited. The reviewer SHALL NOT report the named limit as a defect, SHALL report it as a finding when the revisit condition is already met in the repository, and SHALL report one finding when the limit contradicts a requirement in the repository's specifications.

#### Scenario: A limit below its revisit condition
- **WHEN** a change adds a comment naming a limit and a load threshold that no caller in the repository reaches
- **THEN** the reviewer does not report the limit as a defect.

#### Scenario: A caller meets the revisit condition
- **WHEN** a change adds a comment naming a limit and a load threshold, and a caller in the repository exceeds that threshold
- **THEN** the reviewer reports one finding citing that caller.

#### Scenario: The result records a limit the reviewer accepted
- **WHEN** the reviewer decides that no caller or input in the repository meets the revisit condition of a candidate limit comment
- **THEN** the result lists that comment as a documented limit, with its path and line, under its own heading.

#### Scenario: A limit contradicts a specification requirement
- **WHEN** a documented-limit candidate contradicts a requirement in the repository's specifications
- **THEN** the reviewer reports one finding stating that the limit and the spec disagree and which of the two the change must update
- **AND** the comment is not listed as a documented limit whose condition is not met
- **AND** the result adds one line under the documented-limits list.

#### Scenario: A limit reported against a spec through a range citation
- **WHEN** a numbered finding cites a documented-limit candidate's path followed by a line range that covers the comment's line and names a requirement in the repository's specifications
- **THEN** the finding counts as reporting the limit against the spec
- **AND** the comment is not listed as a documented limit whose condition is not met
- **AND** the result adds the one limit-against-spec line under the documented-limits list.

### Requirement: Shape of the report
The report SHALL open with a one-line verdict, SHALL number every finding across the whole review in one sequence without restarting between groups of work, and SHALL end with a list of what was not verified and why. Each finding SHALL be stated in one or two sentences with `path:line`. A finding in the security category SHALL be written in full prose covering trigger, consequence, and fix.

#### Scenario: Two groups of work in one review
- **WHEN** a review covers two groups of work
- **THEN** findings are numbered 1..N in one sequence without restarting, and the report ends with the list of unresolved evidence.

### Requirement: Verify only by reading
The reviewer SHALL establish findings only from reading the repository. It SHALL NOT run code or tests, and SHALL NOT make network calls. Anything it cannot establish by reading SHALL be listed as not verified rather than reported as confirmed.

#### Scenario: A suspicion needs a test run
- **WHEN** a suspected defect can only be confirmed by running a test
- **THEN** the reviewer lists it in the not-verified list instead of reporting it as a confirmed defect.

### Requirement: Make read failures actionable
When the reviewer cannot read something it needs, the report SHALL state what it looked for and what it found instead, so the developer does not have to guess.

#### Scenario: A consumer is sought under a wrong directory name
- **WHEN** the reviewer looks for a consumer under a directory name that does not exist
- **THEN** the report names both the attempted path and the directory that does exist.

### Requirement: Compare evaluation runs under identical loading
When two reviewer configurations or two revisions are compared, each run SHALL load the same instruction files, skills, plugins, and tools, and the acceptance record SHALL list what each run could load.

#### Scenario: One run loaded an instruction file the other did not
- **WHEN** one compared run loaded an instruction file that the other run did not load
- **THEN** the acceptance record reports the runs as not comparable.

#### Scenario: Each arm records what it loaded
- **WHEN** a faulty arm and a fixed arm of one pair run
- **THEN** each records the instruction files, skills, plugins, and tools it loaded
- **AND** the pair is comparable only when the two loaded sets are equivalent.

### Requirement: Declare the handoffs of a whole-behavior review
For a whole-behavior review the plugin SHALL derive one verdict line from the report's declared handoffs: complete, partial, or not declared. When the reviewer declares none or a partial trace, the plugin SHALL ask it once, in the same restricted session, to state the verified and unresolved handoffs, and SHALL derive the verdict from that reply. A trace with no declared handoffs SHALL be reported as not verified, and a repair reply that declares none SHALL leave the first verdict unchanged.

#### Scenario: The reviewer omits the handoff sections
- **WHEN** the first report has neither handoff section
- **THEN** the plugin asks the reviewer once for both sections and the returned text opens with a verdict derived from the reply.

#### Scenario: A verified handoff plus a missing worker is partial
- **WHEN** the report cites both sides of one handoff and states that a needed worker was not found
- **THEN** the verdict is partial and the missing worker is named as unresolved evidence even without a citation for it.

#### Scenario: One location is not both sides of a handoff
- **WHEN** a declared handoff's two sides resolve to one source location
- **THEN** the trace does not count that handoff as verified on both sides.

#### Scenario: A repair that closes nothing keeps the gaps open
- **WHEN** the report lacked the handoff sections and the bounded repair reply adds no verified handoffs
- **THEN** the result is reported as not verified and the gaps stay listed.

#### Scenario: Reviewer-declared completeness
- **WHEN** every declared handoff cites supporting evidence on both sides and the unresolved section is explicitly empty
- **THEN** the verdict is complete and the result states that the reviewer declared it.

#### Scenario: The reviewer admits it did not open a file
- **WHEN** the first report is partial because an unresolved handoff says a tracked file was not read
- **THEN** the plugin asks the reviewer once to read the files it did not open before keeping a handoff unresolved, and to reply with only the two handoff sections.

#### Scenario: The repair still leaves a handoff unresolved
- **WHEN** the repair reply lists an unresolved handoff with what was looked for
- **THEN** the verdict is partial and the returned report names that handoff.

#### Scenario: A partial repair that declares nothing
- **WHEN** the first report is partial and the repair reply declares no handoff section
- **THEN** the verdict stays partial, the first report is returned unchanged, and the result states that the repair reply declared no handoffs.

### Requirement: Count an unresolved list with a closing explanation as empty
An unresolved section SHALL count as explicitly empty when each of its lines opens with an explicit empty marker such as `None`, `Nothing` or `No unresolved handoffs`, followed by the end of the line or by a sentence end, an em dash or a colon.

#### Scenario: An empty list with a closing explanation
- **WHEN** the unresolved section holds `None. Every handoff listed above was connected by citing both sides.` and every verified handoff cites both sides
- **THEN** the section counts as explicitly empty and the verdict is complete.

#### Scenario: A marker that continues into other words
- **WHEN** the unresolved section holds `None broken outright. The publisher delivers only within one pod.`
- **THEN** the line states an unresolved handoff and the verdict is partial.

### Requirement: Count a bare line number as a location in the cited file
A bare line number that follows a cited path on the same line SHALL count as a location in that file when the two sides of a handoff are counted.

#### Scenario: A range in the cited file is written as a bare line number
- **WHEN** a declared handoff cites `src/api.ts:40` and then `:52-60`, a range in the file cited before it on the same line
- **THEN** the trace counts two locations.

#### Scenario: A bare number that repeats the cited line or is a time
- **WHEN** a declared handoff cites `src/api.ts:40` and then `:40`, or a time such as `10:30`
- **THEN** the trace counts one location.

### Requirement: Replace the first report's handoff sections after a repair
After a repair reply declares the handoff sections, the returned report SHALL carry the repaired handoff sections in place of the first report's handoff sections.

#### Scenario: The repair connects the handoff
- **WHEN** the repair reply lists handoffs cited on both sides and an unresolved section holding `None`
- **THEN** the verdict is complete, the returned report carries the repaired handoff sections in place of the first report's, and the findings of the first report are kept.

### Requirement: Never substitute the calling session for a failed review
When a review times out, fails, or produces no report, the plugin SHALL return the failure together with an instruction not to review the changes in the calling session, because that session is not restricted to reading.

#### Scenario: The review times out
- **WHEN** the review exceeds its time limit and is stopped
- **THEN** the tool result names the timeout, lists the inputs it was going to cover, and tells the calling session to report the failure instead of reviewing itself.

#### Scenario: A failed terminal response is a failed turn
- **WHEN** the child returned progress text earlier in the turn but its terminal response failed
- **THEN** the result is a failed review, never a review assembled from the progress text, and the failure names the host's terminal status or error for the requested turn.

#### Scenario: A formatting-repair failure keeps the original report
- **WHEN** only the formatting repair fails while the original report is usable
- **THEN** the result retains the original report and discloses the repair failure
- **AND** an empty final text is distinguished from a rejection and from a timeout.

### Requirement: State the effect on each project command
When a change touches source code or a configuration file of the project, the reviewer SHALL state for each command the project defines (build, lint, type check, test, migration) whether the change can make it fail, and SHALL report a finding naming the command and the file when it can.

#### Scenario: A change touches lint configuration and code it constrains
- **WHEN** the change modifies a lint configuration file and source files that configuration reads
- **THEN** the reviewer states whether the lint command can fail because of the change
- **AND** when it can, the reviewer reports one finding naming the command and the file that makes it fail.

#### Scenario: A change touches nothing a command reads
- **WHEN** the change touches no source file and no configuration file that a project command reads
- **THEN** the reviewer states that the change cannot make any project command fail.

### Requirement: List the project commands a change can affect
The plugin SHALL list to the reviewer, as facts, only the check commands that the change can affect: those defined in files the change touches, and for each changed source file those of the nearest command-definition file up from its directory, reading no further than the first one found. A definition file the change does not touch SHALL be marked as unchanged. When nothing is found, the list SHALL name the changed configuration files and say the commands were not read.

#### Scenario: Which commands count as check commands
- **WHEN** a definition file declares `lint`, `test:unit`, `dev`, `preview` and `test:watch`
- **THEN** only `lint` and `test:unit` are listed: a command counts when its name contains lint, test, build, type check, check, validate, verify, format, migrate or compile, and not watch, serve, dev, start or preview.

#### Scenario: A definition file declares a development command and a check command
- **WHEN** a definition file the change touches, or the nearest definition file of a changed source file, declares both `dev` and `lint`
- **THEN** only the `lint` command is listed to the reviewer.

#### Scenario: A command defined in an unchanged file reads the changed sources
- **WHEN** the change touches source files under a directory whose own command-definition file is unchanged
- **THEN** the fact list includes the check commands defined in that nearest definition file, marked as defined in an unchanged file
- **AND** the prompt states that these commands read the changed files although their definitions did not change.

#### Scenario: Two packages, each changed file lists only its own commands
- **WHEN** changed source files sit under two different packages, each owning its own command-definition file
- **THEN** each file's commands come from its own nearest definition file and not from the other package's or the repository root's.

#### Scenario: A changed file with no definition file anywhere above it
- **WHEN** the walk from a changed file's directory reaches the repository root without finding a command-definition file
- **THEN** that file contributes no command to the fact list.

#### Scenario: A definition file above a node_modules directory is not followed
- **WHEN** the walk from a changed file crosses a `node_modules` directory
- **THEN** the walk stops and no command-definition file above that directory is read.

#### Scenario: A shared command name resolves per defining path
- **WHEN** a client package and a server package each define a command with the same bare name, and the change touches only the client
- **THEN** assessing the client command leaves the server command unassessed
- **AND** a report mention that cannot be tied to one defining path does not clear either command.

### Requirement: List the commands the report did not mention

The plugin SHALL append to the result, under its own heading, each listed command the report does not mention by its command string, its path, or its script name.

#### Scenario: A listed command never appears in the report
- **WHEN** the report never mentions a listed command's name
- **THEN** the result appends that command under its own heading, capped like the other appended lists.

### Requirement: Stop on cancellation
The plugin SHALL carry the host's abort signal through preflight, queued work, active reviews, and repair. After abort no new batch of that invocation SHALL start, and only that invocation's children SHALL be interrupted. Setup, interruption, and removal SHALL be bounded, protection SHALL not release before confirmed quiescence or removal, and unconfirmed cleanup SHALL surface with a bounded recovery path.

#### Scenario: Abort stops queued and future work
- **WHEN** the caller aborts a running review
- **THEN** no new batch of that invocation starts and the queued batches are cancelled.

#### Scenario: Only the interrupted invocation's children are interrupted
- **WHEN** an invocation is aborted while another review runs
- **THEN** only the aborted invocation's children are interrupted and the other review continues.

#### Scenario: A child created after cancellation is not awaited forever
- **WHEN** a child session resolves after its invocation was already cancelled
- **THEN** the plugin bounds the wait, interrupts and removes that child, and records the outcome.

#### Scenario: A rejected control is not confirmed cleanup
- **WHEN** the interrupt or removal call for a child rejects or does not settle within its bound
- **THEN** the plugin retries within the bounded recovery budget and records the control as unconfirmed, never as quiescent or removed
- **AND** the result surfaces the unconfirmed cleanup with its recovery instruction instead of a confirmed stop.

#### Scenario: A repair-timeout interrupt is bounded and truthful
- **WHEN** the formatting repair times out while the child may still be producing it
- **THEN** the interrupt is attempted under a bound and never awaited without one
- **AND** a child not confirmed interrupted is handed to the final cleanup as possibly running, and quiescence is claimed only after a confirmed stop.

#### Scenario: A cancelled repair is not claimed quiescent
- **WHEN** the formatting repair turn is cancelled by the caller's abort while the repair prompt may still be in flight
- **THEN** the child is handed to the final cleanup as possibly running, so the final cleanup interrupts it instead of claiming quiescence without a stop.

#### Scenario: Unconfirmed cleanup surfaces with a bounded recovery path
- **WHEN** cleanup cannot be confirmed within its bound
- **THEN** the result states that removal is unconfirmed and offers the bounded recovery path instead of claiming the review stopped or freezing shell access silently.

### Requirement: Accept caller-named entry points for a behavior trace
The plugin SHALL accept an optional `entryPoints` input next to `flow`: a non-empty list of at most thirty `path:line` values with a positive line number. When it is present, the plugin SHALL skip the keyword search and give exactly those locations to the reviewer as the caller-supplied candidates. The reviewer SHALL still check each candidate itself.

#### Scenario: A known entry point is pinned
- **WHEN** the caller passes `flow` with `entryPoints` naming `src/jobs.py:12` and the flow description shares no word with the repository
- **THEN** the reviewer's prompt lists `src/jobs.py:12` as a caller-supplied candidate and the result carries no incomplete-search note.

#### Scenario: A list without a flow is rejected
- **WHEN** the caller passes `entryPoints` without `flow`
- **THEN** the review fails with a reason naming `entryPoints` and `flow`, and no child session starts.

#### Scenario: A malformed location is rejected
- **WHEN** an entry is not `path:line` with a positive line number, such as `src/jobs.py` or `src/jobs.py:0`
- **THEN** the review fails with a reason quoting that entry, and no child session starts.

#### Scenario: A list beyond the candidate cap is rejected
- **WHEN** the caller passes more than thirty entry points
- **THEN** the review fails with a reason naming the cap, and no child session starts.
