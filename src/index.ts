import { Plugin } from "@opencode/plugin";
import { changedDefinitionLocations, definitionReferences, untracedDefinitions } from "./changed-definitions.js";
import { addedCommentLocations, unaddressedComments } from "./comment-lines.js";
import { findFlowEntryPoints, flowPrompt, flowVerdict, traceLine } from "./flow-review.js";
import { GUARD_MESSAGE, reviewToolViolation } from "./review-guard.js";
import { abortedReviewResult, delay, errorMessage, REVIEW_TIMEOUT_MS } from "./review-limits.js";
import { reviewPrompt } from "./review-prompt.js";
import { selectChanges } from "./review-selection.js";
import type { ReviewInput } from "./review-selection.js";

type CreatedSession = Awaited<ReturnType<Plugin.Context["session"]["create"]>>;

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
          "Review the current uncommitted changes in the repository read-only and report findings. " +
          "Call this whenever the user asks to review the current changes, the diff, or the working tree. " +
          "When the user asks to review or trace a named behavior, feature, request path, or job end to end " +
          "rather than the current changes, call it with flow set to the user's description of that behavior.",
        input: {
          type: "object",
          properties: { flow: { type: "string", description: "The behavior to trace end to end, in the user's words." } },
          additionalProperties: false,
        },
        execute: async (input, context) => {
          const flow = flowInput(input);
          let child: CreatedSession | undefined;
          let inputs: readonly ReviewInput[] = [];
          try {
            let prompt: string;
            let complete: (report: string) => string;
            if (flow === undefined) {
              inputs = (await selectChanges(ctx.location.directory)).inputs;
              if (inputs.length === 0) {
                return { content: "Nothing to review: there are no staged, unstaged, or untracked changes." };
              }
              const commentLines = inputs.flatMap((input) =>
                input.patch === null ? [] : addedCommentLocations(input.path, input.patch),
              );
              const changedDefinitions = inputs.flatMap((input) =>
                input.patch === null ? [] : changedDefinitionLocations(input.path, input.patch),
              );
              const tracedDefinitions = await definitionReferences(ctx.location.directory, changedDefinitions);
              prompt = reviewPrompt(inputs, commentLines, tracedDefinitions);
              complete = (report) => {
                const unaddressed = unaddressedComments(report, commentLines);
                const untraced = untracedDefinitions(report, tracedDefinitions);
                let content = report;
                if (unaddressed.length > 0) {
                  content += `\n\nAdded comments the reviewer did not address:\n${unaddressed
                    .map((comment) => `- ${comment.path}:${comment.line}`)
                    .join("\n")}`;
                }
                if (untraced.length > 0) {
                  content += "\n\nChanged definitions the reviewer did not trace:";
                  for (const entry of untraced) {
                    content += `\n- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line}, reference not cited:`;
                    for (const reference of entry.references) {
                      content += `\n  - ${reference.path}:${reference.line}`;
                    }
                  }
                }
                return content;
              };
            } else {
              const candidates = await findFlowEntryPoints(ctx.location.directory, flow);
              prompt = flowPrompt(flow, candidates);
              complete = (report) => {
                const verdict = flowVerdict(report);
                const line = traceLine(verdict);
                return verdict === "undeclared"
                  ? `${line}\n\n${report}\n\nThe trace cannot be counted as verified.`
                  : `${line}\n\n${report}`;
              };
            }
            const created = await ctx.session.create({
              parentID: context.sessionID,
              title: "local-reviewer",
              permissions: [
                { action: "*", resource: "*", effect: "deny" },
                { action: "read", resource: "*", effect: "allow" },
                { action: "glob", resource: "*", effect: "allow" },
                { action: "grep", resource: "*", effect: "allow" },
              ],
            });
            child = created;
            guarded.add(created.id);
            const review = (async (): Promise<string> => {
              await ctx.session.prompt({ sessionID: created.id, text: prompt });
              await ctx.session.wait({ sessionID: created.id });
              return finalAssistantText(await ctx.session.context({ sessionID: created.id }));
            })();
            const timedOut = await Promise.race([
              review.then(() => false),
              delay(REVIEW_TIMEOUT_MS).then(() => true),
            ]);
            if (timedOut) {
              review.catch(() => undefined);
              await ctx.session.interrupt({ sessionID: created.id }).catch(() => undefined);
              return abortedReviewResult(`Review timed out after ${REVIEW_TIMEOUT_MS} ms and was stopped.`, inputs);
            }
            const text = await review;
            const report =
              text === "" ? "Review produced no report. Check that a model is configured for this location." : text;
            return { content: complete(report) };
          } catch (error) {
            return abortedReviewResult(`Review failed: ${errorMessage(error)}`, inputs);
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
