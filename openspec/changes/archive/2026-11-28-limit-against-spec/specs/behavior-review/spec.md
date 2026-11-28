# Spec Deltas

## MODIFIED Requirements

### Requirement: Do not report a documented limitation as a defect
A comment counts as a documented limitation only when it names both a known limit of the code and the condition under which the code must be revisited. When a change contains such a comment, the reviewer SHALL NOT report the named limit as a defect. When the reviewer can show that the revisit condition is already met in this repository, it SHALL report that as a finding. When a documented-limit candidate contradicts a requirement in the repository's specifications, the reviewer SHALL report one finding stating that the limit and the spec disagree and which of the two the change must update, citing the comment's path and line and the spec requirement it contradicts. The plugin SHALL NOT list that comment as a documented limit whose condition is not met, and SHALL add one line under the documented-limits list.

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
