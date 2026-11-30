## Why

A reference audit against the shipped plugin found seven defects on top of `bd1201d`: two refusals merge into a clean bill, rejected cleanup controls count as success, a repair-timeout interrupt can await forever, the single-batch path ignores the configured size limit, the scorer passes a fixed arm that restates the seeded defect, snapshot admission misses clean-named answer files, and untracked paths carry no read-or-disclose instruction.

## What Changes

- B1: A batch reply counts as completed only with a usable explicit report: numbered findings, or a verdict backed by a "Not verified" section. Anything else is a failed batch whose reply is preserved; mixed results keep the other batches' findings; valid clean reports stay clean.
- B2: `stopAndRemove` counts only settled successes. Rejected or timed-out interrupt and removal calls retry within the bounded budget and end as unconfirmed cleanup with the recovery path, never as quiescent and removed.
- B3: The formatting-repair timeout bounds its interrupt instead of awaiting it raw, the possibly-running state carries to the final cleanup, and an unconfirmed interrupt is never claimed as quiescence.
- B4: One omission set from the plan drives the single-batch prompt, the prompt's patch rendering, and the coverage line, so an oversized patch is omitted and named at the configured limit.
- E1a: A fixed-arm finding that states the causal claim without scorer-recognized wrong-outcome wording routes to adjudication instead of passing; unrelated findings still pass.
- E4a: Snapshot admission and leak-check also scan file contents for narrow explicit answer markers, including the case's own failure marker; ordinary prose and code are negative controls; the scan's limits are recorded.
- B5: Untracked paths listed without a patch carry an instruction to read the file or disclose it unread under "Not verified", with coverage counts unchanged.

## Capabilities

### Modified Capabilities
- `behavior-review`: Batch completion requires a usable verdict; cleanup and repair-timeout states are truthful; the single batch obeys the size limit; scorer adjudicates doubtful repeats; snapshot admission scans contents; untracked paths are read or disclosed.

## Impact

Product changes land in `src/` with red/green regressions first; scorer and snapshot changes land in `scripts/` with their own tests; the case README and production-readiness documentation move with the behavior. Live-model campaigns are not part of this change.
