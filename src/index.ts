import { Plugin } from "@opencode/plugin";
import { changedDefinitionLocations, definitionReferences } from "./changed-definitions.js";
import type { TracedDefinition } from "./changed-definitions.js";
import { addedCommentLocations } from "./comment-lines.js";
import type { AddedComment } from "./comment-lines.js";
import {
  composeFlowReport,
  findFlowEntryPoints,
  flowPrompt,
  flowRepairPrompt,
  flowVerdict,
  repairNeeded,
  traceLine,
} from "./flow-review.js";
import { GUARD_MESSAGE, reviewToolViolation } from "./review-guard.js";
import { abortedReviewResult, delay, emptyReviewResult, errorMessage, REVIEW_TIMEOUT_MS } from "./review-limits.js";
import { MAX_CONCURRENT_BATCHES, mergeBatchResults, planBatches } from "./review-batches.js";
import type { ReviewBatch } from "./review-batches.js";
import { composeShapedReport, shapeIssues, shapeRepairPrompt } from "./report-shape.js";
import { composeDiffResult, coverageLine, coverageCounts } from "./review-coverage.js";
import { batchCharLimit, batchReviewPrompt, reviewPrompt } from "./review-prompt.js";
import { selectChanges } from "./review-selection.js";
import { childSessionModel, reviewedByLine } from "./review-session.js";
import type { ChildSessionModel } from "./review-session.js";
import type { ReviewInput } from "./review-selection.js";

type CreatedSession = Awaited<ReturnType<Plugin.Context["session"]["create"]>>;

const READ_ONLY_PERMISSIONS = [
  { action: "*", resource: "*", effect: "deny" },
  { action: "read", resource: "*", effect: "allow" },
  { action: "glob", resource: "*", effect: "allow" },
  { action: "grep", resource: "*", effect: "allow" },
] as const;

function finalAssistantText(messages: readonly unknown[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as { type?: string; content?: readonly { type?: string; text?: string }[] } | undefined;
    if (message?.type !== "assistant" || message.content === undefined) continue;
    const text = message.content
      .filter((part) => part.type === "text")
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (text !== "") return text;
  }
  return "";
}

function flowInput(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const flow = (input as { flow?: unknown }).flow;
  return typeof flow === "string" && flow !== "" ? flow : undefined;
}

async function repairReply(
  ctx: Plugin.Context,
  sessionID: string,
  startedAt: number,
  prompt: string,
): Promise<string | null> {
  const remaining = REVIEW_TIMEOUT_MS - (Date.now() - startedAt);
  if (remaining <= 0) return null;
  const answer = async (text: string): Promise<string> => {
    await ctx.session.prompt({ sessionID, text });
    await ctx.session.wait({ sessionID });
    return finalAssistantText(await ctx.session.context({ sessionID }));
  };
  const repair = answer(prompt);
  const repairTimedOut = await Promise.race([repair.then(() => false), delay(remaining).then(() => true)]);
  if (repairTimedOut) {
    await ctx.session.interrupt({ sessionID }).catch(() => undefined);
    return null;
  }
  const repairText = await repair;
  return repairText === "" ? null : repairText;
}

async function shapeRepairTurn(
  ctx: Plugin.Context,
  sessionID: string,
  startedAt: number,
  report: string,
): Promise<string> {
  const issues = shapeIssues(report);
  if (issues.length === 0) return report;
  const repaired = await repairReply(ctx, sessionID, startedAt, shapeRepairPrompt(issues));
  if (repaired === null) return report;
  return shapeIssues(repaired).length < issues.length ? repaired : report;
}

async function runBatchReview(
  ctx: Plugin.Context,
  guarded: Set<string>,
  parentID: string,
  callerModel: ChildSessionModel | undefined,
  prompt: string,
): Promise<string | null> {
  let child: CreatedSession | undefined;
  try {
    const created = await ctx.session.create({
      parentID,
      title: "local-reviewer",
      model: callerModel,
      permissions: [...READ_ONLY_PERMISSIONS],
    });
    child = created;
    guarded.add(created.id);
    const startedAt = Date.now();
    const answer = async (text: string): Promise<string> => {
      await ctx.session.prompt({ sessionID: created.id, text });
      await ctx.session.wait({ sessionID: created.id });
      return finalAssistantText(await ctx.session.context({ sessionID: created.id }));
    };
    const review = answer(prompt);
    const timedOut = await Promise.race([
      review.then(() => false),
      delay(REVIEW_TIMEOUT_MS).then(() => true),
    ]);
    if (timedOut) {
      review.catch(() => undefined);
      await ctx.session.interrupt({ sessionID: created.id }).catch(() => undefined);
      return null;
    }
    const text = await review;
    if (text === "") return null;
    return await shapeRepairTurn(ctx, created.id, startedAt, text);
  } catch {
    return null;
  } finally {
    if (child !== undefined) {
      guarded.delete(child.id);
      await ctx.session.remove({ sessionID: child.id });
    }
  }
}

async function runBatchPool(
  ctx: Plugin.Context,
  guarded: Set<string>,
  parentID: string,
  callerModel: ChildSessionModel | undefined,
  batches: readonly ReviewBatch[],
  prompts: readonly string[],
): Promise<readonly (string | null)[]> {
  const outcomes: (string | null)[] = batches.map(() => null);
  let next = 0;
  const workers = Array.from({ length: Math.min(MAX_CONCURRENT_BATCHES, batches.length) }, async () => {
    while (next < batches.length) {
      const index = next;
      next += 1;
      outcomes[index] = await runBatchReview(ctx, guarded, parentID, callerModel, prompts[index] ?? "");
    }
  });
  await Promise.all(workers);
  return outcomes;
}

async function finishFlowReport(
  ctx: Plugin.Context,
  sessionID: string,
  startedAt: number,
  report: string,
): Promise<string> {
  let verdictSource = report;
  let body = report;
  if (repairNeeded(flowVerdict(report), 0)) {
    const repairText = await repairReply(ctx, sessionID, startedAt, flowRepairPrompt());
    if (repairText !== null) {
      verdictSource = repairText;
      body = composeFlowReport(report, repairText);
    }
  }
  body = await shapeRepairTurn(ctx, sessionID, startedAt, body);
  const verdict = flowVerdict(verdictSource);
  const line = traceLine(verdict);
  const shaped = composeShapedReport(body);
  return verdict === "undeclared" ? `${line}\n\n${shaped}\n\nThe trace cannot be counted as verified.` : `${line}\n\n${shaped}`;
}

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
        description:
          "Review the current uncommitted changes in the repository, or trace a named behavior, in a restricted read-only child session. " +
          "Any request to review, check, or trace code in this repository MUST go through this tool: " +
          "do not read, grep, or glob the repository to review it yourself; this tool is the only way to get the restricted review. " +
          "Call it whenever the user asks to review the current changes, the diff, or the working tree. " +
          "When the user asks to review or trace a named behavior, feature, request path, or job end to end " +
          "rather than the current changes, call it with flow set to the user's description of that behavior. " +
          "If the tool fails, report the failure to the user; do not retry the review by hand.",
        input: {
          type: "object",
          properties: { flow: { type: "string", description: "The behavior to trace end to end, in the user's words." } },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const flow = flowInput(input);
          let child: CreatedSession | undefined;
          let inputs: readonly ReviewInput[] = [];
          let coverage: string | undefined;
          try {
            let prompt: string;
            let commentLines: readonly AddedComment[] = [];
            let tracedDefinitions: readonly TracedDefinition[] = [];
            if (flow === undefined) {
              inputs = (await selectChanges(ctx.location.directory)).inputs;
              if (inputs.length === 0) {
                return { content: "Nothing to review: there are no staged, unstaged, or untracked changes." };
              }
              commentLines = inputs.flatMap((input) =>
                input.patch === null ? [] : addedCommentLocations(input.path, input.patch),
              );
              const changedDefinitions = inputs.flatMap((input) =>
                input.patch === null ? [] : changedDefinitionLocations(input.path, input.patch),
              );
              tracedDefinitions = await definitionReferences(ctx.location.directory, changedDefinitions);
              const limit = batchCharLimit();
              const plan = planBatches(inputs, tracedDefinitions, limit);
              const sizeLimited = new Set<string>(plan.batches.flatMap((batch) => [...batch.omitted]));
              coverage = coverageLine(coverageCounts(inputs, limit, sizeLimited), plan.batches.length);
              if (plan.batches.length === 1) {
                prompt = reviewPrompt(inputs, commentLines, tracedDefinitions);
              } else {
                const caller = await ctx.session.get({ sessionID: context.sessionID });
                const callerModel = childSessionModel(caller);
                const excluded = inputs.filter((input) => input.excluded !== null);
                const prompts = plan.batches.map((batch, index) =>
                  batchReviewPrompt(batch, index + 1, plan.batches.length, commentLines, tracedDefinitions, excluded),
                );
                const outcomes = await runBatchPool(
                  ctx,
                  guarded,
                  context.sessionID,
                  callerModel,
                  plan.batches,
                  prompts,
                );
                if (outcomes.every((outcome) => outcome === null)) {
                  return abortedReviewResult(
                    "Review failed: every batch timed out or returned no report.",
                    inputs,
                    coverage,
                  );
                }
                const merged = mergeBatchResults(
                  plan.batches.map((batch, index) => ({
                    name: batch.name,
                    paths: batch.inputs.map((batchInput) => batchInput.path),
                    report: outcomes[index] ?? null,
                  })),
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
                  ),
                };
              }
            } else {
              const candidates = await findFlowEntryPoints(ctx.location.directory, flow);
              prompt = flowPrompt(flow, candidates);
            }
            const caller = await ctx.session.get({ sessionID: context.sessionID });
            const callerModel = childSessionModel(caller);
            const created = await ctx.session.create({
              parentID: context.sessionID,
              title: "local-reviewer",
              model: callerModel,
              permissions: [...READ_ONLY_PERMISSIONS],
            });
            child = created;
            guarded.add(created.id);
            const startedAt = Date.now();
            const answer = async (text: string): Promise<string> => {
              await ctx.session.prompt({ sessionID: created.id, text });
              await ctx.session.wait({ sessionID: created.id });
              return finalAssistantText(await ctx.session.context({ sessionID: created.id }));
            };
            const review = answer(prompt);
            const timedOut = await Promise.race([
              review.then(() => false),
              delay(REVIEW_TIMEOUT_MS).then(() => true),
            ]);
            if (timedOut) {
              review.catch(() => undefined);
              await ctx.session.interrupt({ sessionID: created.id }).catch(() => undefined);
              return abortedReviewResult(`Review timed out after ${REVIEW_TIMEOUT_MS} ms and was stopped.`, inputs, coverage);
            }
            const text = await review;
            if (text === "") return emptyReviewResult();
            const reviewed = reviewedByLine(callerModel);
            if (flow !== undefined) {
              return { content: `${await finishFlowReport(ctx, created.id, startedAt, text)}\n\n${reviewed}` };
            }
            const childReport = await shapeRepairTurn(ctx, created.id, startedAt, text);
            return {
              content: composeDiffResult(childReport, commentLines, tracedDefinitions, inputs, reviewed),
            };
          } catch (error) {
            return abortedReviewResult(`Review failed: ${errorMessage(error)}`, inputs, coverage);
          } finally {
            if (child !== undefined) {
              guarded.delete(child.id);
              await ctx.session.remove({ sessionID: child.id });
            }
          }
        },
      });
    });
  },
});
