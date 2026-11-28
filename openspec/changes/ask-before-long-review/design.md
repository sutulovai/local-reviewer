# Design

## Context

Trial series on a 438-path diff ran 28 to 35 batches at 31 to 49 minutes, and the calling session heard nothing until the end. The operator decided the tool must ask before a long review and choose its strategy from the answer.

## Goals / Non-Goals

- Goal: a caller sees the plan (batch count, names, worst-case time) and one question before any long run starts, and can answer with a count or "all".
- Non-Goal: a whole-run time limit or cancellation; the per-batch ten-minute budget and the merge order stay as they are.

## Decisions

### The gate lives between planning and dispatch

The gate fires after `planBatches` and before any child session is created, only when the plan needs more than five batches (`ASK_BATCH_THRESHOLD`) and no `batches` input was given. The result is a successful tool return, not a thrown error, and opens with the coverage line already computed from the selected inputs. The estimate is `ceil(batches / concurrency) * 10` minutes with the concurrency `batchConcurrency` reads from the environment, matching the pool that would run.

### A count selects a prefix of the planned batches

`selectedBatchCount` clamps a numeric answer to the plan and leaves the input inert at five batches or fewer, so short plans behave exactly as without the input. The pool runs only the selected prefix; batches past the count enter `mergeBatchResults` as deferred outcomes that render under the same `## Batch: <name> (not reviewed)` heading as failed batches, with their paths and a reason that does not claim a timeout. The coverage line keeps stating the planned batch count, and the fallback head line counts only the batches the review attempted.

### Parsing is strict

`batchesInput` accepts a positive integer or the string "all"; anything else counts as not given, so a plan over five batches asks again rather than guessing.

## Risks / Trade-offs

- The batch prompts still tell each child that other batches review the rest of the diff; in a truncated run some of those batches never run. Accepted: each child still reviews only its own paths, and the final result names the unreviewed ones.
- The question result relies on the tool description to tell the calling session to relay the question; whether callers do so is unmeasured.

## Migration

No data or configuration moves.
