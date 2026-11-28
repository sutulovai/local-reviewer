# Spec Deltas

## MODIFIED Requirements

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
