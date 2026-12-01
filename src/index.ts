import { Plugin } from "@opencode/plugin";
import { changedDefinitionLocations, definitionReferences } from "./changed-definitions.js";
import type { TracedDefinition } from "./changed-definitions.js";
import { addedCommentLocations } from "./comment-lines.js";
import type { AddedComment } from "./comment-lines.js";
import { commentRulePresent } from "./comment-rule.js";
import {
  composeFlowReport,
  declaredCompleteNote,
  MAX_FLOW_ENTRY_POINTS,
  entryPointsInput,
  findFlowEntryPoints,
  flowPrompt,
  flowRepairPrompt,
  flowVerdict,
  repairNeeded,
  traceLine,
} from "./flow-review.js";
import { GUARD_MESSAGE, reviewToolViolation } from "./review-guard.js";
import { projectCommandFacts } from "./project-commands.js";
import type { ProjectCommandFacts } from "./project-commands.js";
import {
  ABORT_DETAIL,
  abortedReviewResult,
  CANCELLED_REVIEW_HEADLINE,
  CREATE_TIMEOUT_MS,
  delay,
  emptyReviewResult,
  errorMessage,
  LATE_CREATE_WAIT_MS,
  REVIEW_TIMEOUT_MS,
} from "./review-limits.js";
import {
  batchesInput,
  batchesQuestionResult,
  batchConcurrency,
  batchDispatch,
  batchFailureSummary,
  mergeBatchResults,
  needsBatchesQuestion,
  planBatches,
  selectedBatchCount,
  UNATTENDED_BATCHES_INSTRUCTION,
  unusableReportHeadline,
  usableBatchReport,
} from "./review-batches.js";
import type { ReviewBatch, BatchRunOutcome } from "./review-batches.js";
import { composeShapedReport } from "./report-shape.js";
import { composeDiffResult, coverageLine, coverageCounts, allExcludedResult } from "./review-coverage.js";
import type { DispatchCounts } from "./review-coverage.js";
import { batchCharLimit, batchReviewPrompt, reviewPrompt } from "./review-prompt.js";
import { preflightBudget, selectChanges, withOmissions } from "./review-selection.js";
import {
  boundedCall,
  boundedTurn,
  boundedInterrupt,
  childSessionModel,
  mayReleaseProtection,
  promptTurn,
  reviewedByLine,
  stopAndRemove,
  unconfirmedRemovalLine,
} from "./review-session.js";
import type { ChildSessionModel, TerminalTurn } from "./review-session.js";
import type { ReviewInput } from "./review-selection.js";

type CreatedSession = Awaited<ReturnType<Plugin.Context["session"]["create"]>>;

type ChildSetup =
  | { readonly kind: "created"; readonly child: CreatedSession }
  | { readonly kind: "cancelled"; readonly child: CreatedSession | undefined }
  | { readonly kind: "timeout" }
  | { readonly kind: "error"; readonly detail: string };

async function createBoundedChild(
  ctx: Plugin.Context,
  parentID: string,
  callerModel: ChildSessionModel | undefined,
  signal: AbortSignal | undefined,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<ChildSetup> {
  const createPromise = ctx.session.create({
    parentID,
    title: "local-reviewer",
    model: callerModel,
    permissions: [...READ_ONLY_PERMISSIONS],
  });
  const created = await boundedCall(createPromise, CREATE_TIMEOUT_MS, sleep, signal);
  if (created.kind === "done") return { kind: "created", child: created.value };
  if (created.kind === "rejected") return { kind: "error", detail: errorMessage(created.error) };
  if (created.kind === "timeout") return { kind: "timeout" };
  const late = await boundedCall(createPromise, LATE_CREATE_WAIT_MS, sleep);
  if (late.kind === "done") return { kind: "cancelled", child: late.value };
  return { kind: "cancelled", child: undefined };
}

function setupTimeoutDetail(): string {
  return `session setup did not settle within ${CREATE_TIMEOUT_MS} ms`;
}

type RepairOutcome = {
  readonly text: string | null;
  readonly failure: string | undefined;
  readonly childMayRun: boolean;
};

async function repairReply(
  ctx: Plugin.Context,
  sessionID: string,
  startedAt: number,
  prompt: string,
  signal?: AbortSignal,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<RepairOutcome> {
  const remaining = REVIEW_TIMEOUT_MS - (Date.now() - startedAt);
  if (remaining <= 0) return { text: null, failure: "no time remained for the repair", childMayRun: false };
  const outcome = await boundedTurn(promptTurn(ctx.session, sessionID, prompt), remaining, sleep, signal);
  if (outcome.kind === "cancelled") {
    return { text: null, failure: "the repair was cancelled: the caller aborted the request", childMayRun: true };
  }
  if (outcome.kind === "timeout") {
    const quiescent = await boundedInterrupt(ctx.session, sessionID, sleep);
    return {
      text: null,
      failure: `the repair timed out after ${remaining} ms`,
      childMayRun: !quiescent,
    };
  }
  if (outcome.turn.kind === "failed") {
    return { text: null, failure: `the repair failed: ${outcome.turn.status}`, childMayRun: false };
  }
  if (outcome.turn.kind === "empty") {
    return { text: null, failure: "the repair reply was empty", childMayRun: false };
  }
  return { text: outcome.turn.text, failure: undefined, childMayRun: false };
}

const READ_ONLY_PERMISSIONS = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "read", resource: "*", effect: "allow" },
  { action: "glob", resource: "*", effect: "allow" },
  { action: "grep", resource: "*", effect: "allow" },
] as const;

function flowInput(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const flow = (input as { flow?: unknown }).flow;
  return typeof flow === "string" && flow !== "" ? flow : undefined;
}

async function runBatchReview(
  ctx: Plugin.Context,
  guarded: Set<string>,
  parentID: string,
  callerModel: ChildSessionModel | undefined,
  prompt: string,
  signal?: AbortSignal,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<BatchRunOutcome> {
  if (signal?.aborted) return { report: null, failure: "cancelled", failureDetail: ABORT_DETAIL };
  let child: CreatedSession | undefined;
  let needsStop = false;
  const attempt = async (): Promise<BatchRunOutcome> => {
    const setup = await createBoundedChild(ctx, parentID, callerModel, signal, sleep);
    if (setup.kind === "cancelled") {
      if (setup.child === undefined) {
        return {
          report: null,
          failure: "cancelled",
          failureDetail: `${ABORT_DETAIL}; child session creation did not settle within ${LATE_CREATE_WAIT_MS} ms after cancellation, so the child could not be removed`,
        };
      }
      child = setup.child;
      guarded.add(child.id);
      needsStop = true;
      return { report: null, failure: "cancelled", failureDetail: ABORT_DETAIL };
    }
    if (setup.kind === "timeout") {
      return { report: null, failure: "setup-error", failureDetail: setupTimeoutDetail() };
    }
    if (setup.kind === "error") {
      return { report: null, failure: "setup-error", failureDetail: setup.detail };
    }
    child = setup.child;
    guarded.add(child.id);
    const turn = await boundedTurn(promptTurn(ctx.session, child.id, prompt), REVIEW_TIMEOUT_MS, sleep, signal);
    if (turn.kind === "cancelled") {
      needsStop = true;
      return { report: null, failure: "cancelled", failureDetail: ABORT_DETAIL };
    }
    if (turn.kind === "timeout") {
      needsStop = true;
      return { report: null, failure: "timeout" };
    }
    if (turn.turn.kind === "failed") {
      return { report: null, failure: "failed", failureDetail: turn.turn.status };
    }
    if (turn.turn.kind === "empty") return { report: null, failure: "empty" };
    const text = turn.turn.text;
    if (!usableBatchReport(text)) {
      return { report: null, failure: "unusable", failureDetail: text };
    }
    return { report: text };
  };
  let outcome: BatchRunOutcome;
  try {
    outcome = await attempt();
  } catch (error) {
    outcome = { report: null, failure: "setup-error", failureDetail: errorMessage(error) };
  }
  if (child === undefined) return outcome;
  const cleanup = await stopAndRemove(ctx.session, child.id, needsStop || signal?.aborted === true, sleep);
  if (mayReleaseProtection(cleanup)) guarded.delete(child.id);
  if (!cleanup.removed) {
    const line = unconfirmedRemovalLine(child.id, cleanup);
    outcome = { ...outcome, unconfirmedRemoval: line };
    if (outcome.failure === "cancelled") {
      outcome = { ...outcome, failureDetail: `${outcome.failureDetail ?? ABORT_DETAIL}; ${line}` };
    }
  } else if (outcome.failure === "cancelled") {
    outcome = { ...outcome, failureDetail: `${ABORT_DETAIL}; the child session was interrupted and removed` };
  }
  return outcome;
}

export async function runBatchPool(
  ctx: Plugin.Context,
  guarded: Set<string>,
  parentID: string,
  callerModel: ChildSessionModel | undefined,
  batches: readonly ReviewBatch[],
  prompts: readonly string[],
  env: Partial<Record<string, string>> = process.env,
  signal?: AbortSignal,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<readonly BatchRunOutcome[]> {
  const outcomes: BatchRunOutcome[] = batches.map(() => ({ report: null }));
  let next = 0;
  const workers = Array.from({ length: Math.min(batchConcurrency(env), batches.length) }, async () => {
    while (next < batches.length) {
      const index = next;
      next += 1;
      outcomes[index] = signal?.aborted
        ? { report: null, failure: "cancelled", failureDetail: ABORT_DETAIL }
        : await runBatchReview(ctx, guarded, parentID, callerModel, prompts[index] ?? "", signal, sleep);
    }
  });
  await Promise.all(workers);
  return outcomes;
}

export async function finishFlowReport(
  ctx: Plugin.Context,
  sessionID: string,
  startedAt: number,
  report: string,
  signal?: AbortSignal,
  entrySearchIncomplete = false,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<{ readonly content: string; readonly childMayRun: boolean }> {
  let verdictSource = report;
  let body = report;
  let repairFailure: string | undefined;
  let undeclaredRepair: string | undefined;
  let childMayRun = false;
  const initial = flowVerdict(report);
  if (repairNeeded(initial, 0)) {
    const repair = await repairReply(ctx, sessionID, startedAt, flowRepairPrompt(initial), signal, sleep);
    if (repair.text !== null) {
      if (initial === "undeclared" || flowVerdict(repair.text) !== "undeclared") {
        verdictSource = repair.text;
        body = composeFlowReport(report, repair.text);
      } else {
        undeclaredRepair =
          "The repair reply declared no handoffs; the original report is kept above unchanged and the trace stays partial.";
      }
    } else {
      repairFailure = repair.failure;
      childMayRun = repair.childMayRun;
    }
  }
  const verdict = flowVerdict(verdictSource);
  const line = traceLine(verdict);
  const shaped = composeShapedReport(body);
  const entryNote = entrySearchIncomplete
    ? "\n\nEntry-point search incomplete: the flow grep failed partway; the candidate entry points supplied to the reviewer may not cover the repository."
    : "";
  const declared = verdict === "traced" ? `\n\n${declaredCompleteNote()}` : "";
  const unverified = verdict === "undeclared" ? "\n\nThe trace cannot be counted as verified." : "";
  const disclosed =
    repairFailure === undefined
      ? ""
      : `\n\nThe formatting repair did not complete (${repairFailure}); the original report is kept above unchanged.`;
  return {
    content: `${line}\n\n${shaped}${entryNote}${declared}${unverified}${disclosed}${
      undeclaredRepair === undefined ? "" : `\n\n${undeclaredRepair}`
    }`,
    childMayRun,
  };
}

export const REVIEW_TOOL_DESCRIPTION =
  "Review the current uncommitted changes in the repository, or trace a named behavior, in a restricted read-only child session. " +
  "Any request to review, check, or trace code in this repository MUST go through this tool: " +
  "do not read, grep, or glob the repository to review it yourself; this tool is the only way to get the restricted review. " +
  "Call it whenever the user asks to review the current changes, the diff, or the working tree. " +
  "When the user asks to review or trace a named behavior, feature, request path, or job end to end " +
  "rather than the current changes, call it with flow set to the user's description of that behavior; when you already know the entry point, also pass it in entryPoints as path:line. " +
  "When the result asks how many batches to review, put the question to the user and call the tool again " +
  "with the user's answer as the batches input (a number, or \"all\"); do not answer it yourself. " +
  `${UNATTENDED_BATCHES_INSTRUCTION} ` +
  "If the tool fails, report the failure to the user; do not retry the review by hand.";

export default Plugin.define({
  id: "local-reviewer",
  async setup(ctx) {
    const guarded = new Set<string>();

    await ctx.tool.hook("execute.before", (event) => {
      const violation = reviewToolViolation(event.tool, guarded.has(event.sessionID));
      if (violation !== null) throw new Error(violation);
    });

    // INVARIANT: ShellCreateBefore carries no session ID, so the guard can only be scoped to in-flight reviews, not to sessions.
    await ctx.shell.hook("create.before", () => {
      if (guarded.size === 0) return;
      throw new Error(`${GUARD_MESSAGE} shell commands are not allowed while a review runs.`);
    });

    await ctx.tool.transform((editor) => {
      editor.add({
        name: "review_changes",
        description: REVIEW_TOOL_DESCRIPTION,
        input: {
          type: "object",
          properties: {
            flow: { type: "string", description: "The behavior to trace end to end, in the user's words." },
            entryPoints: {
              type: "array",
              minItems: 1,
              maxItems: MAX_FLOW_ENTRY_POINTS,
              items: { type: "string" },
              description:
                "Known entry points for flow, each as path:line. When set, the keyword search is skipped and these are the candidates.",
            },
            batches: {
              anyOf: [{ type: "integer", minimum: 1 }, { type: "string", enum: ["all"] }],
              description:
                'How many batches to review when the diff needs more than five: a number of batches, or "all" for every batch.',
            },
          },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const signal: AbortSignal | undefined = context.signal;
          const flow = flowInput(input);
          let child: CreatedSession | undefined;
          let needsStop = false;
          let poolOutcomes: readonly BatchRunOutcome[] = [];
          const unconfirmedLines: string[] = [];
          const runReview = async (): Promise<{ readonly content: string }> => {
            let inputs: readonly ReviewInput[] = [];
            let coverage: string | undefined;
            const budget = preflightBudget();
            if (signal?.aborted) return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
            const pinned = entryPointsInput(input);
            if (pinned?.ok === false) return abortedReviewResult(`Review failed: ${pinned.reason}.`, inputs, coverage);
            try {
            let prompt: string;
            let entrySearchIncomplete = false;
            let singleBatches: readonly ReviewBatch[] = [];
            let commentLines: readonly AddedComment[] = [];
            let tracedDefinitions: readonly TracedDefinition[] = [];
            let commands: ProjectCommandFacts = { commands: [], configFiles: [] };
            let commentRule = true;
            if (flow === undefined) {
              const selection = await selectChanges(ctx.location.directory, budget, signal);
              inputs = selection.inputs;
              const topLevel = selection.topLevel;
              if (signal?.aborted) return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
              if (inputs.length === 0) {
                return {
                  content: withOmissions(
                    "Nothing to review: there are no staged, unstaged, or untracked changes.",
                    budget.omissions,
                  ),
                };
              }
              if (inputs.every((input) => input.excluded !== null)) {
                return { content: withOmissions(allExcludedResult(inputs), budget.omissions) };
              }
              commentRule = await commentRulePresent(topLevel);
              commands = await projectCommandFacts(inputs, topLevel);
              commentLines = inputs.flatMap((input) =>
                input.patch === null ? [] : addedCommentLocations(input.path, input.patch),
              );
              const changedDefinitions = inputs.flatMap((input) =>
                input.patch === null ? [] : changedDefinitionLocations(input.path, input.patch),
              );
              tracedDefinitions = await definitionReferences(topLevel, changedDefinitions, budget, signal);
              if (signal?.aborted) return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
              const limit = batchCharLimit();
              const plan = planBatches(inputs, tracedDefinitions, limit, budget);
              const sizeLimited = new Set<string>(plan.batches.flatMap((batch) => [...batch.omitted]));
              coverage = coverageLine(coverageCounts(inputs, limit, sizeLimited), plan.batches.length);
              const requested = batchesInput(input);
              if (needsBatchesQuestion(requested, plan.batches.length)) {
                const questionCoverage = coverageLine(coverageCounts(inputs, limit, sizeLimited), plan.batches.length, {
                  planned: plan.batches.length,
                  attempted: 0,
                  completed: 0,
                  failed: 0,
                  deferred: plan.batches.length,
                  patchesSent: 0,
                });
                return batchesQuestionResult(
                  withOmissions(questionCoverage, budget.omissions),
                  plan.batches,
                  batchConcurrency(),
                );
              }
              const selectedCount = selectedBatchCount(requested, plan.batches.length);
              const plannedBatches = plan.batches.slice(0, selectedCount);
              const deferredBatches = plan.batches.slice(selectedCount);
              if (plan.batches.length === 1) {
                prompt = reviewPrompt(
                  inputs,
                  commentLines,
                  tracedDefinitions,
                  commands,
                  commentRule,
                  plan.batches[0]?.omitted ?? new Set(),
                );
                singleBatches = plan.batches;
              } else {
                const caller = await ctx.session.get({ sessionID: context.sessionID });
                const callerModel = childSessionModel(caller);
                const excluded = inputs.filter((input) => input.excluded !== null);
                const prompts = plannedBatches.map((batch, index) =>
                  batchReviewPrompt(batch, index + 1, plan.batches.length, commentLines, tracedDefinitions, excluded, commands, commentRule),
                );
                const outcomes = await runBatchPool(
                  ctx,
                  guarded,
                  context.sessionID,
                  callerModel,
                  plannedBatches,
                  prompts,
                  process.env,
                  signal,
                );
                poolOutcomes = outcomes;
                if (signal?.aborted && outcomes.every((outcome) => outcome.report === null) && deferredBatches.length === 0) {
                  return abortedReviewResult(
                    `Review cancelled: the caller aborted the request (${batchFailureSummary(outcomes)}).`,
                    inputs,
                    coverage,
                  );
                }
                const dispatch = batchDispatch(plan.batches.length, plannedBatches, outcomes, deferredBatches);
                const merged = mergeBatchResults(
                  [
                    ...plannedBatches.map((batch, index) => {
                      const outcome = outcomes[index];
                      const batchOutcome = {
                        name: batch.name,
                        paths: batch.inputs.map((batchInput) => batchInput.path),
                        report: outcome === undefined ? null : outcome.report,
                      };
                      if (outcome === undefined || outcome.failure === undefined) return batchOutcome;
                      return outcome.failureDetail === undefined
                        ? { ...batchOutcome, failure: outcome.failure }
                        : { ...batchOutcome, failure: outcome.failure, failureDetail: outcome.failureDetail };
                    }),
                    ...deferredBatches.map((batch) => ({
                      name: batch.name,
                      paths: batch.inputs.map((batchInput) => batchInput.path),
                      report: null,
                      deferred: true,
                    })),
                  ],
                  budget.omissions,
                );
                return {
                  content: composeDiffResult(
                    merged,
                    commentLines,
                    tracedDefinitions,
                    inputs,
                    reviewedByLine(callerModel),
                    plan.batches.length,
                    sizeLimited,
                    commands,
                    commentRule,
                    dispatch,
                  ),
                };
              }
            } else {
              if (signal?.aborted) return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
              const entrySearch =
                pinned === undefined
                  ? await findFlowEntryPoints(ctx.location.directory, flow)
                  : { candidates: pinned.points, incomplete: false };
              if (signal?.aborted) return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
              entrySearchIncomplete = entrySearch.incomplete;
              prompt = flowPrompt(flow, entrySearch.candidates, entrySearch.incomplete);
            }
            const caller = await ctx.session.get({ sessionID: context.sessionID });
            const callerModel = childSessionModel(caller);
            const setup = await createBoundedChild(ctx, context.sessionID, callerModel, signal);
            if (setup.kind === "cancelled") {
              if (setup.child !== undefined) {
                child = setup.child;
                guarded.add(child.id);
                needsStop = true;
              }
              return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
            }
            if (setup.kind === "timeout") {
              return abortedReviewResult(`Review failed: ${setupTimeoutDetail()}.`, inputs, coverage);
            }
            if (setup.kind === "error") {
              return abortedReviewResult(`Review failed: ${setup.detail}`, inputs, coverage);
            }
            child = setup.child;
            guarded.add(child.id);
            const startedAt = Date.now();
            const outcome = await boundedTurn(promptTurn(ctx.session, child.id, prompt), REVIEW_TIMEOUT_MS, delay, signal);
            if (outcome.kind === "cancelled") {
              needsStop = true;
              return abortedReviewResult(CANCELLED_REVIEW_HEADLINE, inputs, coverage);
            }
            if (outcome.kind === "timeout") {
              needsStop = true;
              return abortedReviewResult(
                `Review timed out after ${REVIEW_TIMEOUT_MS} ms and was stopped.`,
                inputs,
                coverage,
              );
            }
            if (outcome.turn.kind === "failed") {
              return abortedReviewResult(`Review failed: ${outcome.turn.status}.`, inputs, coverage);
            }
            if (outcome.turn.kind === "empty") return emptyReviewResult();
            const text = outcome.turn.text;
            const reviewed = reviewedByLine(callerModel);
            if (flow !== undefined) {
              const finished = await finishFlowReport(ctx, child.id, startedAt, text, signal, entrySearchIncomplete);
              if (finished.childMayRun) needsStop = true;
              return {
                content: `${finished.content}\n\n${reviewed}`,
              };
            }
            if (!usableBatchReport(text)) {
              return abortedReviewResult(unusableReportHeadline(text), inputs, coverage);
            }
            return {
              content: composeDiffResult(
                withOmissions(text, budget.omissions),
                commentLines,
                tracedDefinitions,
                inputs,
                reviewed,
                1,
                singleBatches[0]?.omitted,
                commands,
                commentRule,
                batchDispatch(1, singleBatches, [{ report: text }], []),
              ),
            };
          } catch (error) {
            const headline = signal?.aborted
              ? CANCELLED_REVIEW_HEADLINE
              : `Review failed: ${errorMessage(error)}`;
            return abortedReviewResult(headline, inputs, coverage);
          }
          };
          const result = await runReview();
          if (child !== undefined) {
            const cleanup = await stopAndRemove(ctx.session, child.id, needsStop || signal?.aborted === true);
            if (mayReleaseProtection(cleanup)) guarded.delete(child.id);
            if (!cleanup.removed) unconfirmedLines.push(unconfirmedRemovalLine(child.id, cleanup));
          }
          for (const outcome of poolOutcomes) {
            if (outcome.unconfirmedRemoval !== undefined) unconfirmedLines.push(outcome.unconfirmedRemoval);
          }
          return unconfirmedLines.length === 0
            ? result
            : { content: `${result.content}\n\n${unconfirmedLines.join("\n\n")}` };
        },
      });
    });
  },
});
