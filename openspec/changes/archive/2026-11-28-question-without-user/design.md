# Design: question-without-user

## Context

The ask-before-long-review gate returns the batches question as a successful tool result. The tool description tells the calling session to put the question to the user. A measured unattended run (records `playground/results/phase-d-gate/pd3-gate-1/2.json`) showed the calling session instead answering the question itself and starting all 28 batches, so both host processes ran past the 900 s timeout and were killed.

## Goals / Non-Goals

- Goal: the calling session sees, together with the question, what to do when no user can answer: re-call the tool with `batches` = "all" and say in its reply that the choice was made for that reason.
- Non-Goal: changing the gate, the threshold, the batch plan, or the result shape beyond the one instruction line.

## Decisions

### One shared sentence in the description and the result

The instruction is one constant in `src/review-batches.ts`, used verbatim as the last sentence of `REVIEW_TOOL_DESCRIPTION` in `src/index.ts` and as the last line of `batchesQuestionResult`. The description alone did not stop the measured session from answering itself; the instruction must sit where the question is read. It is the last line so it is read with the question, and the result keeps exactly one question sentence.

### The requirement text stays unchanged

The modified requirement text is at 491 characters and the strict check rejects more than 500, so the unattended behavior is carried entirely by the new scenario.

## Risks / Trade-offs

- A session could still ignore both instructions; the scenario and tests pin what the tool hands over, not what the calling session does. Accepted: the measured defect was a missing instruction, not a disobeyed one.
