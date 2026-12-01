## ADDED Requirements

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
