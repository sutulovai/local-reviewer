# Spec Deltas

## MODIFIED Requirements

### Requirement: Declare the handoffs of a whole-behavior review
For a whole-behavior review the plugin SHALL derive one verdict line from the report's declared handoffs: complete, partial, or not declared. When the reviewer declares none, or declares a partial trace, the plugin SHALL ask it once, in the same restricted session, to state the verified and unresolved handoffs, and SHALL derive the verdict from that reply. A trace with no declared handoffs SHALL be reported as not verified. A repair reply that declares no handoffs SHALL leave the verdict of the first report unchanged.

An unresolved section counts as explicitly empty when each of its lines opens with an explicit empty marker such as `None`, `Nothing` or `No unresolved handoffs`, followed by the end of the line or by a sentence end, an em dash or a colon. A line that continues the marker with other words, such as `None broken outright.`, states an unresolved handoff.

After a repair reply declares the handoff sections, the returned report SHALL carry the repaired handoff sections in place of the first report's handoff sections.

#### Scenario: The reviewer omits the handoff sections
- **WHEN** the first report has neither handoff section
- **THEN** the plugin asks the reviewer once for both sections and the returned text opens with a verdict derived from the reply.

#### Scenario: A verified handoff plus a missing worker is partial
- **WHEN** the report cites both sides of one handoff and states that a needed worker was not found
- **THEN** the verdict is partial and the missing worker is named as unresolved evidence even without a citation for it.

#### Scenario: One location is not both sides of a handoff
- **WHEN** a declared handoff's two sides resolve to one source location
- **THEN** the trace does not count that handoff as verified on both sides.

#### Scenario: A range in the cited file is written as a bare line number
- **WHEN** a declared handoff cites `src/api.ts:40` and then `:52-60`, a range in the file cited before it on the same line
- **THEN** the trace counts two locations; a bare number that repeats the cited line, or a time such as `10:30`, adds none.

#### Scenario: A repair that closes nothing keeps the gaps open
- **WHEN** the report lacked the handoff sections and the bounded repair reply adds no verified handoffs
- **THEN** the result is reported as not verified and the gaps stay listed.

#### Scenario: Reviewer-declared completeness
- **WHEN** every declared handoff cites supporting evidence on both sides and the unresolved section is explicitly empty
- **THEN** the verdict is complete and the result states that the reviewer declared it.

#### Scenario: An empty list with a closing explanation
- **WHEN** the unresolved section holds `None. Every handoff listed above was connected by citing both sides.` and every verified handoff cites both sides
- **THEN** the section counts as explicitly empty and the verdict is complete.

#### Scenario: The reviewer admits it did not open a file
- **WHEN** the first report is partial because an unresolved handoff says a tracked file was not read
- **THEN** the plugin asks the reviewer once to read the files it did not open before keeping a handoff unresolved, and to reply with only the two handoff sections.

#### Scenario: The repair connects the handoff
- **WHEN** the repair reply lists handoffs cited on both sides and an unresolved section holding `None`
- **THEN** the verdict is complete, the returned report carries the repaired handoff sections in place of the first report's, and the findings of the first report are kept.

#### Scenario: The repair still leaves a handoff unresolved
- **WHEN** the repair reply lists an unresolved handoff with what was looked for
- **THEN** the verdict is partial and the returned report names that handoff.

#### Scenario: A partial repair that declares nothing
- **WHEN** the first report is partial and the repair reply declares no handoff section
- **THEN** the verdict stays partial, the first report is returned unchanged, and the result states that the repair reply declared no handoffs.
