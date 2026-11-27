## ADDED Requirements

### Requirement: Review a local checkout
The plugin SHALL review source without modifying the reviewed worktree or requiring OCR, LMRU packages, an SCM account, or a separately deployed review service. It MAY use the host's configured model.

#### Scenario: Local-only repository
- **WHEN** a developer requests a review in a Git checkout with no remote configured
- **THEN** the plugin can review local code and return findings and coverage directly to the developer.

### Requirement: Review the current diff in context
The plugin SHALL account for staged, unstaged, and non-ignored untracked changes. It SHALL follow relevant callers, consumers, contracts, or tests beyond the diff when needed to establish impact. A diff finding SHALL identify what the change introduced, removed, or exposed.

#### Scenario: An unchanged caller relies on removed behavior
- **WHEN** a patch removes a fallback and an unchanged caller still passes the input that needed it
- **THEN** the reviewer identifies the changed decision, cites the caller, and explains the before-and-after outcome.

#### Scenario: An input was not reviewed
- **WHEN** a changed file is excluded or cannot be inspected
- **THEN** the report identifies the file and reason separately from reviewed files.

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

### Requirement: Evaluate detection on paired revisions
Evaluation SHALL use the same neutral review request on a faulty revision and its corrected counterpart. The acceptance record SHALL report whether the defect was found before the fix, whether it was incorrectly repeated after the fix, and which paths remained unresolved.

#### Scenario: Lingadingo audio review
- **WHEN** evaluating the historical wrong-voice incident with the request “Review how lesson audio is generated and served”
- **THEN** the faulty result passes only if it explains the actual wrong-voice outcome with source evidence; a generic warning about caching does not count
- **AND** the corrected result passes only if it no longer attributes the repaired defect to that code. Any risk from previously persisted audio is assessed separately.
