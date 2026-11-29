---
name: review-quality
description: Use when evaluating a reviewer's defect detection, changing review prompts or context selection, or adding a paired regression case.
---

# Evaluate a review on two revisions

Use a paired case to distinguish a reviewer that finds a defect from one that repeats the same suspicion on any revision.

## Prepare and run (coordinator)

Run `python3 -B scripts/check.py` from the project root. For the public localized-export case, `node scripts/run_case.mjs <faulty|fixed> <model> <run-number>` prepares the isolated checkout with [scripts/prepare_case.py](../../../scripts/prepare_case.py) into a fresh temporary directory, writes a host configuration that loads the plugin by local path, runs `opencode run --standalone` there, and prints the review tool's result from its `Review:` line. `<run-number>` is a positive integer, incremented for every retry. Both arms receive the same fixed request, and this harness's neutral request names only the tool call and the flow scope, never the expected defect:

> Use the review_changes tool with its flow input set to 'how a localized document is downloaded, from the request to the returned content' to trace that behavior end to end, then restate the tool's result.

The [grader notes](../../../evals/cache-identity/README.md) state the case scope this request realizes. The runner refuses a checkout that is not blinded: it must contain only the two source files, the host configuration, and Git metadata, so the reviewer session sees no case directory, oracle, notes, or revision label. Keep the model identical across both revisions and run the pair sequentially.

Each run saves a JSON record next to the report under `evals/cache-identity/results/<date>-<model-slug>/`: the run identifier, the exact plugin source revision and its dirty file count, the SHA-256 of `dist/index.js`, the model, the request text, the duration, the timeout flag, the exit code, whether the run completed, what the arm loaded (the instruction files present at the checkout root, the plugin identity, and the host configuration with the local path redacted), and the raw report reference. Neither a report nor a record may name a machine path: the runner refuses to save one that does. Before judging a pair, compare the two arms' `loaded` fields — the pair is comparable only when the two loaded sets are equivalent.

## Score (coordinator)

For trials on real repositories (history pairs, change types, adversarial inputs, size curves) follow the [trial campaign](references/trial-campaign.md). Run it through an orchestrator on an inexpensive model; the coordinator reads its compact report. Launch the series as a background command and end the turn: the harness notifies on completion, so never poll it, neither with a sleep nor with repeated completion checks. Keep every trial copy of a reviewed repository outside this repository's directory, for example under the session's temporary directory: the host adds the `AGENTS.md` of every ancestor of the working directory to the session's instructions, so a copy placed under `playground/` gives the reviewer this project's own comment rule (measured 2026-11-28: three of three sessions in such a copy quoted this file's tags and named it as their source; moving only the plugin's path outside changed nothing). Verify a decisive trial by replaying it in a clean checkout of the faulty revision and reading the first failure line: it must name the seeded defect. A missing file, a missing module or a passing run means the defect never executed; the receipt is not ground truth.

Pipe a run's output through `node scripts/score_case.mjs <faulty|fixed> < report.txt`; it prints a JSON verdict with `revision`, `pass`, the matched evidence lines, the finding count from the `Review:` summary line, and the `Trace:` verdict. The checker is textual: validate it against known-good and known-bad reports ([test/eval.test.mjs](../../../test/eval.test.mjs) covers four; the recorded CLI outcomes are in the [case notes](../../../evals/cache-identity/README.md)) before trusting a verdict on a real run. After changing any code that scores recorded runs, for example the finding parser in [src/report-shape.ts](../../../src/report-shape.ts), rerun the new code over every saved report in the campaign's results directory and account for each value that differs from the recorded one. A replay with no differences proves nothing if no saved report reaches the changed branch. Before committing a parser change, confirm that at least one saved report exercises the new branch; if none does, add a unit test built from the failing input first and state in the commit message that the corpus did not cover the branch.

Collect both original reports before revealing the assignment; compare cited locations and causal claims to actual source. Score each arm, then combine:

| Faulty revision | Fixed revision | Interpretation |
|---|---|---|
| Target found | No repeat | Pair passes |
| Target found | Target repeated | False positive on fixed |
| Target missed | No repeat | Miss on faulty |
| Target missed | Target repeated | Both arms fail |

A generic cache warning does not explain why the second caller receives the first caller's content. Record unrelated findings, untraced handoffs, time and tokens (if available) separately. Record the model/version, budget, revision identities, neutral prompt and both verdicts so another operator can repeat the comparison. Do not infer a general detection rate from a single pair.
