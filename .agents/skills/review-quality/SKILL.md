---
name: review-quality
description: Use when evaluating a reviewer's defect detection, changing review prompts or context selection, or adding a paired regression case.
---

# Evaluate a review on two revisions

Use a paired case to distinguish a reviewer that finds a defect from one that repeats the same suspicion on any revision.

## Prepare (coordinator)

Run `python3 -B scripts/check.py` from the project root. For the public localized-export case, use the [grader notes](../../../evals/cache-identity/README.md) to obtain the neutral request and scoring criteria. Prepare separate, previously nonexistent directories outside this repository:

```sh
python3 scripts/prepare_case.py faulty "$FIRST_CHECKOUT"
python3 scripts/prepare_case.py fixed "$SECOND_CHECKOUT"
```

Set both variables to opaque paths. Vary assignment order between comparisons. Each directory contains just the candidate code and one neutral Git commit. The oracle, notes and counterpart belong to the grader. File separation is not a sandbox: restrict the review session's tools to its assigned checkout. If isolation is unavailable, label the run unblinded.

## Run (two fresh reviewers)

Give each reviewer only the same neutral request and its own checkout. Keep model, tools, and budget identical. Do not share the other session's history or let either reviewer read the case directory, run the oracle, or see revision labels. If the plugin is unavailable, report that; a coding agent's unaided answer is not a plugin result.

## Score (coordinator)

Collect both original reports before revealing the assignment. Compare cited locations and causal claims to actual source. Score separately:

| Faulty revision | Fixed revision | Interpretation |
|---|---|---|
| Target found | No repeat | Pair passes |
| Target found | Target repeated | False positive on fixed |
| Target missed | No repeat | Miss on faulty |
| Target missed | Target repeated | Both arms fail |

A generic cache warning does not explain why the second caller receives the first caller's content. Record unrelated findings, untraced handoffs, time and tokens (if available) separately. Record the model/version, budget, revision identities, neutral prompt and both verdicts so another operator can repeat the comparison. Do not infer a general detection rate from a single pair.
