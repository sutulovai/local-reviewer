## ADDED Requirements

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
The plugin SHALL extract from the selected inputs the command definitions the change touches and list them to the reviewer as facts with where each command is defined, naming the changed build or configuration files alongside. When no command definition is changed, the list SHALL name the configuration files that changed and state that the commands themselves were not read. The plugin SHALL append to the result, under its own heading, each listed command the report does not mention at all.

#### Scenario: A listed command never appears in the report
- **WHEN** the report never mentions a listed command's name
- **THEN** the result appends that command under its own heading, capped like the other appended lists.
