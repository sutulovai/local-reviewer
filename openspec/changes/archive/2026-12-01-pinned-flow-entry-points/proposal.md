## Why

A caller that already knows the entry point of a behavior — for example a review queue built from an inventory of `path:line` triggers — cannot hand it to the behavior trace. The trace derives its candidates from a keyword search over the flow description, so a common word floods the candidate cap and the known entry point may never reach the reviewer.

## What Changes

- `review_changes` accepts an optional `entryPoints` list of `path:line` values next to `flow`.
- When the list is present, the keyword search is skipped and exactly those locations are given to the reviewer as the caller-supplied candidates.
- A malformed list, a list without `flow`, or a list longer than the candidate cap fails the review with a reason instead of starting a child session.

## Impact

- `behavior-review`: one new requirement on the behavior trace's input.
- Reviewer prompt, verdict, repair, and coverage are unchanged.
