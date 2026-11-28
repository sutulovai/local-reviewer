# Spec Deltas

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
