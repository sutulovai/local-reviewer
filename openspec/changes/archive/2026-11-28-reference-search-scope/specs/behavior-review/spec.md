## MODIFIED Requirements

### Requirement: Trace references of changed definitions
The plugin SHALL extract the names of functions, types, and variables that a patch defines in recognized code files by line patterns, without a parser. It SHALL find references to each such name with a case-sensitive word-bounded search of the repository, excluding prose files (`.md`, `.mdx`, `.txt`, `.rst`), including untracked files, and SHALL list the references to the reviewer as facts. The search SHALL still cover source, tests, fixtures, and configuration files, including string references in them.

#### Scenario: A reference outside the tracked change is listed
- **WHEN** an unchanged or untracked file calls a definition the patch adds
- **THEN** the fact list gives that caller's path and line to the reviewer.

#### Scenario: A name mentioned only in prose is no reference
- **WHEN** a changed definition's name appears in a documentation or skill file and in no source or configuration file
- **THEN** the result lists no reference for that definition.
