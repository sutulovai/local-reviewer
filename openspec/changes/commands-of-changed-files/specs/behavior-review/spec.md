# Spec Delta

## MODIFIED Requirements

### Requirement: List the project commands a change can affect
The plugin SHALL extract from the selected inputs the command definitions the change touches and list them to the reviewer as facts with where each command is defined, naming the changed build or configuration files alongside. For each changed source file, the list SHALL include the commands defined in the nearest command-definition file walking up from that file's directory, marking the commands of a definition file the change does not touch as defined in an unchanged file, and SHALL NOT read definition files above the first one found on that walk. When no command definition is changed and none is found on the walk, the list SHALL name the configuration files that changed and state that the commands themselves were not read. The plugin SHALL append to the result, under its own heading, each listed command the report does not mention by its command string, its path, or its script name.

#### Scenario: A listed command never appears in the report
- **WHEN** the report never mentions a listed command's name
- **THEN** the result appends that command under its own heading, capped like the other appended lists.

#### Scenario: A command defined in an unchanged file reads the changed sources
- **WHEN** the change touches source files under a directory whose own command-definition file is unchanged
- **THEN** the fact list includes the commands defined in that nearest definition file, marked as defined in an unchanged file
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
