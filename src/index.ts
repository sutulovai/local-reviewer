import { Plugin } from "@opencode/plugin";
import { selectChanges } from "./review-selection.js";
import type { ReviewInput } from "./review-selection.js";

const READ_ONLY_TOOLS = new Set(["read", "glob", "grep"]);

const GUARD_MESSAGE = "Blocked by local-reviewer: this session is read-only.";

type CreatedSession = Awaited<ReturnType<Plugin.Context["session"]["create"]>>;

export interface AddedComment {
  readonly path: string;
  readonly line: number;
}

export const MAX_TOTAL_PATCH_CHARS = 200_000;

const REVIEW_TIMEOUT_MS = 600_000;

const SLASH_COMMENT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".java",
  ".kt",
  ".go",
  ".rs",
  ".c",
  ".h",
  ".cpp",
  ".cs",
  ".swift",
  ".scala",
]);

const HASH_COMMENT_EXTENSIONS = new Set([".py", ".rb", ".sh", ".bash", ".yml", ".yaml", ".toml", ".tf", ".sql", ".properties"]);

const SLASH_COMMENT_LINE = /^(?:\/\/|\/\*|\*)/;

const HASH_COMMENT_LINE = /^#/;

function commentLinePattern(path: string): RegExp | null {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (name.toLowerCase() === "dockerfile") return HASH_COMMENT_LINE;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const extension = name.slice(dot).toLowerCase();
  if (SLASH_COMMENT_EXTENSIONS.has(extension)) return SLASH_COMMENT_LINE;
  if (HASH_COMMENT_EXTENSIONS.has(extension)) return HASH_COMMENT_LINE;
  return null;
}

export function patchesOverBudget(inputs: readonly ReviewInput[], limit: number): ReadonlySet<string> {
  const omitted = new Set<string>();
  let total = 0;
  for (const input of inputs) {
    if (input.patch === null) continue;
    if (total + input.patch.length > limit) {
      omitted.add(input.path);
      continue;
    }
    total += input.patch.length;
  }
  return omitted;
}

export function reviewToolViolation(tool: string, isReviewSession: boolean): string | null {
  if (!isReviewSession || READ_ONLY_TOOLS.has(tool)) return null;
  return `${GUARD_MESSAGE} tool '${tool}' is not allowed.`;
}

export function addedCommentLocations(path: string, patch: string): readonly AddedComment[] {
  const pattern = commentLinePattern(path);
  if (pattern === null) return [];
  const comments: AddedComment[] = [];
  let line = 0;
  for (const raw of patch.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("@@") || raw.startsWith("\\")) {
      const header = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      const start = header?.[1];
      if (start !== undefined) line = Number.parseInt(start, 10);
      continue;
    }
    if (raw.startsWith("+")) {
      const content = raw.slice(1).trim();
      if (line > 0 && pattern.test(content)) comments.push({ path, line });
      line += 1;
      continue;
    }
    if (raw.startsWith("-")) continue;
    line += 1;
  }
  return comments;
}

export function unaddressedComments(report: string, comments: readonly AddedComment[]): readonly AddedComment[] {
  return comments.filter((comment) => !report.includes(`${comment.path}:${comment.line}`));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds).unref();
  });
}

export function abortedReviewResult(headline: string, inputs: readonly ReviewInput[]): { readonly content: string } {
  const lines = [headline, "Inputs the review was going to cover:"];
  for (const input of inputs) {
    lines.push(`- ${input.path} (${input.status})`);
  }
  return { content: lines.join("\n") };
}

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

function reviewPrompt(inputs: readonly ReviewInput[], commentLines: readonly AddedComment[]): string {
  const omitted = patchesOverBudget(inputs, MAX_TOTAL_PATCH_CHARS);
  const reviewed = inputs.filter((input): input is ReviewInput & { excluded: null } => input.excluded === null);
  const excluded = inputs.filter((input): input is ReviewInput & { excluded: string } => input.excluded !== null);
  const lines = [
    "Review the current changes in this repository.",
    "Use only the read, glob, and grep tools. You have no write, edit, or shell access.",
    "",
    "Changed inputs:",
  ];
  for (const input of reviewed) {
    if (omitted.has(input.path)) {
      lines.push(`- ${input.path}: patch omitted (total diff size limit); read the file with the read tool`, "");
      continue;
    }
    lines.push(`- ${input.path} (${input.status})`);
    if (input.patch !== null) {
      lines.push("", "```diff", input.patch.trimEnd(), "```", "");
    }
  }
  if (commentLines.length > 0) {
    lines.push("", "Added comment lines (facts from the diffs):");
    for (const comment of commentLines) {
      lines.push(`- ${comment.path}:${comment.line}`);
    }
    lines.push("Judge each one in the report: does it say why it exists?");
  }
  if (excluded.length > 0) {
    lines.push("", "Excluded inputs (not reviewed):");
    for (const input of excluded) {
      lines.push(`- ${input.path} (${input.status}): ${input.excluded}`);
    }
  }
  lines.push(
    "",
    "Report:",
    "- Each finding with path, line, trigger (the condition that fires the defect), expected behavior, and actual behavior.",
    "- Follow affected callers and consumers outside the diff when needed to establish impact, and cite the evidence you found.",
    "- Separately report what you could not verify; do not present unverifiable claims as findings.",
    "- Also report, with path and line, every comment the change adds that does not say why it exists (a workaround, an external-system constraint, an invariant, or an incident reference); phrase each such finding as a comment without a stated reason. Do not report comments that do say why.",
    "- Write no comments yourself.",
  );
  return lines.join("\n");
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
