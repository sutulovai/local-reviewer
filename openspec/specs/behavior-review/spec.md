# behavior-review Specification

## Purpose
Define a local plugin that reviews uncommitted changes or traces a named behavior in a separate read-only session, states its own coverage, and records what it could not verify, without any infrastructure.

## Requirements

### Requirement: Review a local checkout
The plugin SHALL review source without modifying the reviewed worktree or requiring another review tool, an SCM account, or a separately deployed review service. It MAY use the host's configured model.

#### Scenario: Local-only repository
- **WHEN** a developer requests a review in a Git checkout with no remote configured
- **THEN** the plugin can review local code and return findings and coverage directly to the developer.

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

### Requirement: Declare the handoffs of a whole-behavior review
For a whole-behavior review the plugin SHALL derive one verdict line from the report's declared handoffs: complete, partial, or not declared. When the reviewer declares none, the plugin SHALL ask it once, in the same restricted session, to state the verified and unresolved handoffs, and SHALL derive the verdict from that reply. A trace with no declared handoffs SHALL be reported as not verified.

#### Scenario: The reviewer omits the handoff sections
- **WHEN** the first report has neither handoff section
- **THEN** the plugin asks the reviewer once for both sections and the returned text opens with a verdict derived from the reply.

### Requirement: Never substitute the calling session for a failed review
When a review times out, fails, or produces no report, the plugin SHALL return the failure together with an instruction not to review the changes in the calling session, because that session is not restricted to reading.

#### Scenario: The review times out
- **WHEN** the review exceeds its time limit and is stopped
- **THEN** the tool result names the timeout, lists the inputs it was going to cover, and tells the calling session to report the failure instead of reviewing itself.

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

### Requirement: List the commands the report did not mention

The plugin SHALL append to the result, under its own heading, each listed command the report does not mention by its command string, its path, or its script name.

#### Scenario: A listed command never appears in the report
- **WHEN** the report never mentions a listed command's name
- **THEN** the result appends that command under its own heading, capped like the other appended lists.
