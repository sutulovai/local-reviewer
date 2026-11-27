## Implementation slices

- [x] Agree on the host entry point and read-only access boundary. Verify a local repository with no remote.
- [x] Select the current diff, including untracked files. Account for excluded and unreadable inputs.
- [ ] Search the whole repository, including tests, fixtures, configuration and string references, before reporting code as unused or dead.
- [ ] Recognize a comment that names both a limit and its revisit condition; skip that limit as a defect unless the condition is already met in this repository.
- [ ] Produce the report shape: one-line verdict, one numbering sequence across all findings, one-or-two-sentence findings with `path:line`, full prose for security findings, closing not-verified list.
- [ ] Establish findings only by reading the repository; list anything needing execution or network access as not verified.
- [ ] State the attempted path and what exists instead whenever a needed read fails.
- [ ] Record what each compared evaluation run could load; mark runs with different loaded sets as not comparable.
- [ ] Validate the evaluation checker against a known-good and a known-bad review result before it scores a real one.
- [x] Report a changed decision that affects an unchanged caller. Reject a candidate when a downstream guard prevents the alleged impact.
- [ ] Trace a named flow across a handoff. Distinguish evidence of the final result from a missing consumer.
- [ ] Run the implemented reviewer against both blinded localized-export revisions and record separate outcomes.

The synthetic fixture and contributor checks are prerequisites, not evidence that any product slice is complete.
