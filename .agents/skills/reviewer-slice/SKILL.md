---
name: reviewer-slice
description: Use when scoping, assigning, or implementing one local-reviewer behavior from an OpenSpec scenario.
---

# Deliver one observable behavior

Start at `AGENTS.md`. Read the selected scenario and inspect the current checkout before naming edit paths. Run `git status --short` to identify work you do not own. A scenario describes product behavior. Building an evaluation fixture instead is a different assignment.

## Turn a review technique into an independent feature

Write down its input, the decision it makes, the evidence it needs and its failure outcome. For example, a changed return value is a reason to follow an unchanged caller. Reading both files alone does not establish that the caller receives a different result. Verify the value at the call site.

Keep deterministic work (Git selection, citation bounds, coverage accounting) separate from model judgment (which caller matters, what changed, whether a guard prevents harm). Borrow a technique only when it improves a named scenario. A public test, not an optional reference checkout, defines compatibility. Do not copy reference source, prompts, or fixtures.

| Starting point | Useful context | Evidence at completion |
|---|---|---|
| Current diff | Inventory staged, unstaged, and untracked inputs. Resolve rules for the paths in scope. Expand from a changed decision to its caller or downstream guard. | Account for skipped inputs. Check cited coordinates against the reviewed side of the diff. |
| Named workflow | Follow one trigger through calls, storage, or messages until a user-visible outcome. Read the consumer as well as the producer. | Cite the connection at each material handoff. A missing consumer leaves a gap, not a defect or a clean bill of health. |

If work is split between reviewers, group files that establish the same behavior. Give one coordinator responsibility for checking cross-group handoffs, rejecting unsupported candidates, and merging repeated findings. Grouping by file count alone can separate a producer from the only code that explains its effect.

## Decide whether a worker can start

First locate the approved entry point that would actually produce the requested output. If that prerequisite is missing, return only `BLOCKED: <missing decision>; NEXT: <prerequisite slice>`. The allowed write set is empty. End the response there. A standalone detector tailored to the sample input cannot demonstrate the product behavior.

## Worker handoff for a ready slice

The coordinator fills these slots before dispatch. A worker with no conversation history should need only this checkout and the brief. Every brief tells the worker that comments are not allowed by default: a comment is permitted only with a reason tag (`WORKAROUND:`, `EXTERNAL:`, `INVARIANT:`, `INCIDENT:`) or, in test files, a `given`/`when`/`then` label, and `python3 -B scripts/check.py` rejects any other comment.

| Slot | Content |
|---|---|
| Deliverable | Product behavior **or** evaluation infrastructure; one scenario heading and repo-relative spec path. |
| Inputs and ownership | Starting revision, relevant existing paths, exact allowed writes, and prerequisites. |
| Acceptance | Trigger, observable result and a nearby case that must still work. |
| Proof | A focused failing check, then the same check passing. Separate observed output from assumptions. |
| Stop | Return a blocker for an undecided host contract, overlapping edits, or missing dependency. No redesign, commits, or pushes. |
| Receipt | Changed paths, checks and outcomes, unresolved cases. Never substitute a plan for an implementation receipt. |

For “unchanged caller loses fallback,” the product output is a finding citing the changed decision **and** the unchanged call, with the affected input and outcome. A caller that handles the missing value is the negative control. If no review entry point exists and no host contract is approved, return that blocker instead of inventing an adapter.

Use independent workers only for disjoint writes. Keep cross-slice decisions with the coordinator. The coordinator inspects the actual diff and reruns the decisive check before accepting a receipt. Worker model choice is local operator policy, not a dependency of the plugin.
