# Spec Deltas

## MODIFIED Requirements

### Requirement: Report unexplained comments added by a diff
When the reviewed repository's own instructions require a reason for comments, the reviewer SHALL report each comment the change adds that does not name why the comment exists, as a finding with its path and line. The reviewer SHALL NOT report added comments that name a workaround, an external-system constraint, an invariant, or an incident. The plugin SHALL read the instruction file at the reviewed repository's root named `AGENTS.md`, `CLAUDE.md`, or `GEMINI.md`, and SHALL treat the rule as present only when that file's text names comments and requires a reason for them. When no such instruction is found, the plugin SHALL NOT list comment facts to the reviewer, SHALL NOT ask for comment findings, SHALL NOT append the list of unaddressed comments, and SHALL state in one line that comments were not judged because the repository sets no rule.

#### Scenario: An added untagged comment is reported
- **WHEN** an instruction file at the reviewed repository's root requires a reason for comments, and a patch adds a comment line that gives no reason for the comment to exist
- **THEN** the reviewer reports a finding citing that comment's path and line.

#### Scenario: An added comment names an invariant
- **WHEN** an instruction file at the reviewed repository's root requires a reason for comments, and a patch adds a comment stating an invariant the code must not break
- **THEN** the reviewer does not report that comment as a finding.

#### Scenario: The repository sets no rule for comments
- **WHEN** no instruction file at the reviewed repository's root requires a reason for comments
- **THEN** the prompt lists no comment facts and asks for no comment findings, the result appends no list of unaddressed comments, and the result states in one line that comments were not judged because the repository sets no rule.

#### Scenario: An instruction file mentions comments without requiring a reason
- **WHEN** an instruction file at the reviewed repository's root names comments but requires no reason for them
- **THEN** the plugin treats the rule as absent and the result states that comments were not judged.
