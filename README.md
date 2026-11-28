# Local Reviewer

**Review what changed. Trace what it affects.**

An OpenCode plugin that follows uncommitted Git changes into their callers, or traces a behavior from trigger to outcome without a diff.

For developers who use OpenCode and want a second read before committing their changes or editing unfamiliar code.

[Quick start](#quick-start) · [Example review](#what-a-review-looks-like) · [Recorded trace](evals/cache-identity/results/2026-11-27-zai-coding-plan-glm-5.3-flash/run-1-faulty.md) · [Technical reference](REVIEW-REFERENCE.md)

![A changed file and an unchanged caller, connected to the change's observable effect.](docs/images/local-reviewer.png)

## Two ways to review

- **Before committing:** “Review the current changes.” Check staged, unstaged, and untracked files. Look for callers that depend on the old behavior.
- **Before changing unfamiliar code:** “Trace how an export request becomes a downloadable file.” Follow the handoffs and see which connections the reviewer could not establish.

## How it works

![Diff review gathers Git changes and caller references; behavior trace searches for entry points. Both use a read-only review session and return a report with evidence and gaps.](docs/images/review-workflow.png)

1. **Gather context.** For a diff, collect changes and search for references to changed definitions. Split large diffs into batches. For a trace, search for likely entry points.
2. **Read in a separate session.** The review session can read, glob, and grep. It cannot edit files, run tests, or open a shell.
3. **Return evidence and gaps.** Diff coverage counts inputs offered, not files read. It can count untracked files listed by path only. The trace prompt asks the reviewer to cite source handoffs or mark them unresolved. Both say what wasn’t verified.

## What a review looks like

Say a patch removes a default locale. The export worker hasn’t changed, but it still passes jobs with no locale. The useful finding connects both files.

**Illustrative report excerpt**

```text
Coverage: 1 changed path, 1 offered with its patch, 0 listed without one. 1 batch.
Review: 1 finding, no shape issues, see "Not verified" at the end

Exports without an explicit locale now fail.

## Findings

1. `src/format.ts:18` removes the default locale, but the unchanged worker
   at `src/export-worker.ts:42` still passes jobs without one. Those jobs
   now fail instead of producing an export with the default locale.

## Not verified

- The export job and its tests were not run.
```

In a [recorded trace](evals/cache-identity/results/2026-11-27-zai-coding-plan-glm-5.3-flash/run-1-faulty.md) of a synthetic export fixture, the reviewer found that a French request could receive cached English content. The [corrected fixture](evals/cache-identity/results/2026-11-27-zai-coding-plan-glm-5.3-flash/run-2-fixed.md) produced no finding in the paired run. Neither trace executed the code.

## Quick start

You need Git, Node.js 22.12+, and OpenCode with a configured model. The plugin was tested on OpenCode v2.4.1. Build it from source:

```sh
git clone https://github.com/sutulovai/local-reviewer
cd local-reviewer
npm ci
npm run build
mkdir -p ~/.local/share/local-reviewer
cp -R dist package.json ~/.local/share/local-reviewer
```

Load the plugin from that copy, not from the checkout: OpenCode adds the instructions of the repository a plugin is loaded from to the review session, and this repository's contributor rules (for example its comment rule) have no place in your project. In the Git project you want to review, add the absolute path of the copy to `plugins` in `opencode.json`:

```json
{
  "plugins": ["/home/you/.local/share/local-reviewer"]
}
```

Open OpenCode in that project and ask **“Use `review_changes` to review the current changes.”** Check that OpenCode calls the tool; an answer from the main session alone is not a restricted review. There’s no slash command. On a diff that needs more than five review batches, the tool returns the batch names, a worst-case time estimate, and one question; put the question to the user and call the tool again with the answer as the `batches` input (a number, or `all`). When no user can answer because the session runs unattended, call the tool again with `batches` set to `all` and say in your reply that the choice was made for that reason.

## Know the limits

- **Local checkout, not necessarily local inference.** No Git remote, repository hosting account, or separate review service is required. A remote model provider may receive diffs and file contents.
- **Read-only is not redaction.** Don’t send secrets to a model you don’t trust. The review report may quote what it reads.
- **Shell commands are blocked during review.** This applies to other sessions in the same OpenCode instance, not just the reviewer.
- **A source trace is not a test run.** Coverage and report checks show what the plugin supplied and how the report is structured. They cannot prove findings are correct or complete.
- **Diff mode reviews uncommitted changes only.** No commit ranges or staged-only mode. Excluded inputs and failed batches are reported.

See the [technical reference](REVIEW-REFERENCE.md) for implementation, boundaries, and development checks. [Production readiness](docs/production-readiness.md) lists what is proven, what is not, and the open decisions. For contributions, read [AGENTS.md](AGENTS.md). Licensed under [Apache-2.0](LICENSE).
