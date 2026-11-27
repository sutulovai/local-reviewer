import { Plugin } from "@opencode/plugin";
import { addedCommentLocations, unaddressedComments } from "./comment-lines.js";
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
          "Call this whenever the user asks to review the current changes, the diff, or the working tree.",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_input: unknown, context) => {
          let child: CreatedSession | undefined;
          let inputs: readonly ReviewInput[] = [];
          try {
            inputs = (await selectChanges(ctx.location.directory)).inputs;
            if (inputs.length === 0) {
              return { content: "Nothing to review: there are no staged, unstaged, or untracked changes." };
            }
            const commentLines = inputs.flatMap((input) =>
              input.patch === null ? [] : addedCommentLocations(input.path, input.patch),
            );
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
              await ctx.session.prompt({ sessionID: created.id, text: reviewPrompt(inputs, commentLines) });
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
            const unaddressed = unaddressedComments(report, commentLines);
            const content =
              unaddressed.length === 0
                ? report
                : `${report}\n\nAdded comments the reviewer did not address:\n${unaddressed
                    .map((comment) => `- ${comment.path}:${comment.line}`)
                    .join("\n")}`;
            return { content };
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
