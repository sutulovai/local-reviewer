# Spec Delta

## MODIFIED Requirements

### Requirement: List the project commands a change can affect
The plugin SHALL list to the reviewer, as facts, the check commands — commands whose defining name names lint, test, build, type check (typecheck), check, validate, verify, format (fmt), migrate, or compile, or a compound of these such as `test:unit`, `lint:fix`, or `type-check` — that the change touches, with where each is defined, and for each changed source file the check commands of the nearest command-definition file up from its directory, reading no further than the first one found. A defining name that contains watch, serve, dev, start, or preview is not a check command. A changed script under a `scripts/` directory SHALL be listed by its path only when its file name names a check command. Commands of a definition file the change does not touch SHALL be marked as defined in an unchanged file. When nothing is found, the list SHALL name the changed configuration files and say the commands were not read.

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
