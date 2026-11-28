---
name: review-quality
description: Use when evaluating a reviewer's defect detection, changing review prompts or context selection, or adding a paired regression case.
---

# Evaluate a review on two revisions

Use a paired case to distinguish a reviewer that finds a defect from one that repeats the same suspicion on any revision.

## Prepare and run (coordinator)

Run `python3 -B scripts/check.py` from the project root. For the public localized-export case, `node scripts/run_case.mjs <faulty|fixed> <model>` prepares the isolated checkout with [scripts/prepare_case.py](../../../scripts/prepare_case.py) into a fresh temporary directory, writes a host configuration that loads the plugin by local path, runs `opencode run --standalone` there with the neutral request from the [grader notes](../../../evals/cache-identity/README.md), and prints the review tool's result from its `Review:` line. The runner refuses a checkout that is not blinded: it must contain only the two source files, the host configuration, and Git metadata, so the reviewer session sees no case directory, oracle, notes, or revision label. Keep the model identical across both revisions and run the pair sequentially.

## Score (coordinator)

For trials on real repositories (history pairs, change types, adversarial inputs, size curves) follow the [trial campaign](references/trial-campaign.md). Run it through an orchestrator on an inexpensive model; the coordinator reads its compact report. Launch the series as a background command and end the turn: the harness notifies on completion, so never poll it, neither with a sleep nor with repeated completion checks. Keep every frozen build of the plugin outside this repository's directory, for example under the session's temporary directory, and load it from there: a plugin loaded from a path inside this checkout makes the host add this repository's own `AGENTS.md` to the reviewer's instructions, so the reviewer carries this project's comment rule into repositories that have none (measured 2026-11-28: a session in a foreign checkout quoted the tags and named this file as their source; the same build copied outside the checkout added nothing). Verify a decisive trial by replaying it in a clean checkout of the faulty revision and reading the first failure line: it must name the seeded defect. A missing file, a missing module or a passing run means the defect never executed; the receipt is not ground truth.

Pipe a run's output through `node scripts/score_case.mjs <faulty|fixed> < report.txt`; it prints a JSON verdict with `revision`, `pass`, the matched evidence lines, the finding count from the `Review:` summary line, and the `Trace:` verdict. The checker is textual: validate it against known-good and known-bad reports ([test/eval.test.mjs](../../../test/eval.test.mjs) covers four; the recorded CLI outcomes are in the [case notes](../../../evals/cache-identity/README.md)) before trusting a verdict on a real run. After changing any code that scores recorded runs, for example the finding parser in [src/report-shape.ts](../../../src/report-shape.ts), rerun the new code over every saved report under `playground/results/` and account for each value that differs from the recorded one. A replay with no differences proves nothing if no saved report reaches the changed branch. Before committing a parser change, confirm that at least one saved report exercises the new branch; if none does, add a unit test built from the failing input first and state in the commit message that the corpus did not cover the branch.

Collect both original reports before revealing the assignment; compare cited locations and causal claims to actual source. Score each arm, then combine:

| Faulty revision | Fixed revision | Interpretation |
|---|---|---|
| Target found | No repeat | Pair passes |
| Target found | Target repeated | False positive on fixed |
| Target missed | No repeat | Miss on faulty |
| Target missed | Target repeated | Both arms fail |

A generic cache warning does not explain why the second caller receives the first caller's content. Record unrelated findings, untraced handoffs, time and tokens (if available) separately. Record the model/version, budget, revision identities, neutral prompt and both verdicts so another operator can repeat the comparison. Do not infer a general detection rate from a single pair.
