# Delta: 2026-11-29 reference-audit remediation

## MODIFIED Requirements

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
