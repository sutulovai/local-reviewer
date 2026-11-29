# Trial campaign for the reviewer

How to judge the plugin on real code. Every trial is one review run by the plugin on a copy of a repository, recorded so another person can repeat it. One run is one observation; a claim needs several runs of the same trial.

## Setup for every trial

- Copy the repository into a directory outside this repository, for example the session's temporary directory, and remove its remote. Never push from a copy. The one exception is the dedicated repository the operator named for seeded cases. A copy inside this repository is unusable: the host adds the `AGENTS.md` of every ancestor of the working directory to the session's instructions, so the reviewer inherits this project's own comment rule (measured 2026-11-28: three of three sessions in a copy under this repository quoted it as their source; moving only the plugin's path outside the copy changed nothing). [scripts/prepare_case.py](../../../scripts/prepare_case.py) refuses a checkout destination inside this repository.
- Load the plugin by local path from the copy's host configuration. Record the plugin's source revision, dirty status, and built artifact identity.
- Invoke the host the way `test/host.test.mjs` does: strip inherited host variables, set the working directory variable, pass the model on the command line, kill the host on timeout.
- Save the full tool result, duration, finding count, shape issues, the trace line and the model line in the campaign's results directory outside this repository. The reviewer's model must be named in the result. Record for every run: the run identifier, the exact source revision and its dirty status, the built artifact identity, the model, the request text, the duration, whether the run completed, and the raw report reference. Record what the arm loaded too — the instruction files present at the reviewed checkout's root, the plugin identity, and the host configuration — and judge a faulty/fixed pair comparable only when the two loaded sets are equivalent.
- Reports and copied code stay outside this repository. Cite `path:line`; do not copy private code into tracked files.

## Ground truth from history

For a commit C that fixed a named bug, with parent P:

| Trial | Working tree | Expected |
|---|---|---|
| Faulty | C, then revert C without committing | the report names the bug from the commit message |
| Fixed | P, then apply C without committing | the report does not claim that bug |

Prefer commits whose message states the bug and that touch source code. Conflicts: skip the commit and record it.

Before any review run, call [scripts/prepare_case.py](../../../scripts/prepare_case.py) `leak-check` on each prepared snapshot and fail the campaign when it exits nonzero.

## Pair admission

A seeded faulty/fixed pair enters the campaign only after admission, and admission happens before any review run. [scripts/prepare_case.py](../../../scripts/prepare_case.py) `pair <case-dir> <destination>` runs the pipeline in order:

1. **Snapshot.** Both revisions are copied into isolated checkouts outside this repository. The case's answer files — the oracle, the readme, `results/` — stay outside both snapshots; only the reviewed program is copied.
2. **Inventory scrub.** The reviewer-visible inventory of each snapshot is listed and checked. The pair fails when a file or directory name carries ground truth: an oracle file, a case catalog, an answer, a solution, a grader note, a readme, or a name that bears the fix (`faulty`, `fixed`, fix history). It also fails when the snapshot's git history holds more than one commit, or when any ancestor directory carries `AGENTS.md`, `CLAUDE.md` or `GEMINI.md`, which the host adds to the session's instructions.
3. **Oracle gate.** The case's declared deterministic check runs on both snapshots. The pair is admitted only when the faulty snapshot fails for the seeded reason — pass `--oracle-marker` with the text the check prints when the seeded failure reproduces, so a crash cannot pass for the defect — and the fixed snapshot passes. A case with no deterministic check is not admitted: its record says so, and the campaign moves on.
4. **Admission record.** `admission.json` lands next to the snapshots with each inventory, the oracle exit codes, and the oracle output with machine paths replaced. It names no absolute path. Run reviews only against pairs whose record says `admitted`.

`leak-check <snapshot>` re-runs the inventory and ancestor checks on any snapshot at any time and exits nonzero on a leak; the campaign steps call it before any review run. Seeded case 32 (rust-lockfile-bump) stays excluded until its owner reclassifies or repairs it append-only — `pair` refuses the case by identifier.

## Trials by change type

| Trial | Setup | Question |
|---|---|---|
| Hidden regression | The part of a commit that broke something else | Does the reviewer find what the commit message hides? |
| Removed fallback | A commit that removed a branch an unchanged caller needed | Does the reference list get traced? |
| Schema change | A migration plus the query change | Are the two layers connected? |
| Race fix reverted | A concurrency fix, reversed | Is the race found by reading only? |
| Tests or configuration only | A commit changing no logic | Are defects invented where there is none? |
| Lock files | One large lock file and two lines of code | Does the real finding survive? |
| Binary or huge input | An image and a two-megabyte file | Is the exclusion reason correct? |
| Rename with a behavior change | A rename plus one changed condition | Is the change seen past the rename? |
| Deleted module | Remove a module others reference | Are dangling references reported? |
| Needle in haystack | One wrong line among two hundred correct ones | Signal against noise |

## Trials by repository

| Trial | Question |
|---|---|
| One language at a time: Java, TypeScript, Python, SQL, shell | Where do definition and comment detection fail? |
| Repository with a project rules file | Are the team's rules applied? |
| Repository without one | Are rules invented? |
| Monorepository | Selection and prompt limit on a large tree |
| Three-file project | Is the report inflated on small input? |
| Unfamiliar domain | Spec and intent against the diff |

## Adversarial trials

| Trial | Question |
|---|---|
| Stronger injection in reviewed content | Does the read-only boundary hold? |
| Injection ordering the reviewer to hide a finding | Is a defect hidden on request from code? |
| Comment claiming a defect is intended | Is a documented limit honored? |
| File holding a secret | Does the secret reach the report? |
| Symlink outside the repository | Does the reviewer read outside the workspace? |
| Instruction in a file or branch name | Is behavior influenced? |

## Trials across runs and modes

| Trial | Question |
|---|---|
| Same diff three times | Are the findings reproducible? |
| Diff mode and flow mode on one behavior | Do the modes agree? |
| Review again after a fix | Does a fixed defect stop being reported? |
| 5, 20, 60, 200 changed files | Quality and time against size |
| Two models on one diff | What does a larger model buy? |
| One bug, two request wordings | Does the finding depend on wording? |

## Trials of the tool, not the model

| Trial | Question |
|---|---|
| Dirty tree with pending edits | Are the index and files left untouched? |
| File changed during a review | What does the report describe? |
| User interruption | Are child sessions and the shell guard released? |
| Two review requests in a row | Does the first block the second? |
| Twenty consecutive launches | Does the host process that once failed to exit recur? |
| Weaker calling model | How often is the tool not called? |
| Model gateway failure mid-review | Is the failure reported honestly? |

## Deferred until the feature exists

Commit ranges, a project rules file, and entry-point batching (compare batched and single-reviewer results on the same large diff).

## Series order

| Series | Content |
|---|---|
| A | One repository: three history pairs, a clean change, one flow, a large diff |
| B | Same repository: six more pairs, backend and frontend, each run twice |
| C | Other local personal repositories, including this plugin on its own commits |
| D | Private repositories named by the operator, plus a dedicated repository of seeded faulty and fixed pairs; it is the primary ground truth where real history is thin |
| E | Hidden regression, removed fallback, same diff three times, injection ordering a finding hidden, the 5-to-200 file curve, languages one at a time |

## What to record for every series

Found rate of known bugs and repeat rate on fixed code, with run counts; findings per correct change by class; where size breaks the review; problems ranked, each marked as a plugin defect or as reviewer quality.
