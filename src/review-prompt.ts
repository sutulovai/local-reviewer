import type { TracedDefinition } from "./changed-definitions.js";
import type { AddedComment } from "./comment-lines.js";
import { candidateLimitComments } from "./comment-lines.js";
import type { ProjectCommandFacts } from "./project-commands.js";
import { cappedConfigFiles } from "./project-commands.js";
import type { ReviewBatch } from "./review-batches.js";
import { NOT_FINDINGS_HEADING_TEXT, NOT_VERIFIED_HEADING_TEXT } from "./report-shape.js";
import type { ReviewInput } from "./review-selection.js";

export const MAX_TOTAL_PATCH_CHARS = 200_000;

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

export function batchCharLimit(env: Partial<Record<string, string>> = process.env): number {
  const raw = env.LOCAL_REVIEWER_BATCH_LIMIT;
  if (raw === undefined) return MAX_TOTAL_PATCH_CHARS;
  const trimmed = raw.trim();
  if (/^[0-9]+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (parsed >= 1) return parsed;
  }
  throw new Error(
    `Invalid LOCAL_REVIEWER_BATCH_LIMIT "${raw}": not a positive integer; refused instead of silently substituting the default ${MAX_TOTAL_PATCH_CHARS}.`,
  );
}

export const NO_FINDINGS_LINE = "No defects found.";

const REPORT_RULES = [
  "Report:",
  "- Open with a one-line verdict.",
  `- If you find no defects, make the line "${NO_FINDINGS_LINE}" one of the report's lines (as the opening verdict or on its own line), backed by the Not verified section. A report that numbers no findings and does not carry that exact line is not a usable review result.`,
  "- Number every finding in one sequence from 1 across the whole review, without restarting between groups of work.",
  "- Each finding with path, line, trigger (the condition that fires the defect), expected behavior, and actual behavior, stated in one or two sentences.",
  `- A finding states behavior that is wrong for a concrete caller or input: name the caller or input and the wrong outcome it receives. A command the project defines (build, lint, test, migration) that fails after the change is also a finding: name the command and the file that makes it fail. A statement of correct behavior, a hardening idea with no current wrong outcome, or a style remark is not a finding: put it under a "## ${NOT_FINDINGS_HEADING_TEXT}" heading and never number it.`,
  "- State for each command the project defines (build, lint, type check, test, migration) whether the change can make it fail; report a finding naming the command and the file when it can.",
  "- Follow affected callers and consumers outside the diff when needed to establish impact, and cite the evidence you found.",
  `- End the report with a "## ${NOT_VERIFIED_HEADING_TEXT}" heading listing what you could not verify and why; do not present unverifiable claims as findings.`,
  "- Also report, with path and line, every comment the change adds that does not say why it exists (a workaround, an external-system constraint, an invariant, or an incident reference); phrase each such finding as a comment without a stated reason. Do not report comments that do say why.",
  "- When a changed file holds a credential, token or key, report its path and line and never write its value.",
  "- When a read, glob or grep you needed fails or returns nothing, say in the Not verified section what path or pattern you tried and what does exist there instead.",
  "- Write no comments yourself.",
];

function reportRules(commentRule: boolean): readonly string[] {
  if (commentRule) return REPORT_RULES;
  return REPORT_RULES.filter((rule) => !rule.startsWith("- Also report, with path and line, every comment"));
}

function commentLinesBlock(lines: readonly AddedComment[]): string[] {
  if (lines.length === 0) return [];
  return [
    "",
    "Added comment lines (facts from the diffs):",
    ...lines.map((comment) => `- ${comment.path}:${comment.line}`),
    "Judge each one in the report: does it say why it exists?",
  ];
}

function limitCandidatesBlock(limits: readonly AddedComment[]): string[] {
  if (limits.length === 0) return [];
  return [
    "",
    "Documented-limit candidates (facts from the diffs):",
    ...limits.map((limit) => `- ${limit.path}:${limit.line}: ${limit.text}`),
    "Each of these comments states a limit of the code together with the condition under which the code must be revisited. For each one, search the repository for a caller or an input that meets that revisit condition. Report a finding only when you find one, and cite both that caller or input and the comment's path and line in the finding. When you find none, do not report the limit as a defect; name the comment under the notes heading as a documented limit whose revisit condition is not met. If a candidate contradicts a requirement in the repository's specifications, report one finding that states the limit and the spec disagree and which of the two the change must update, citing the comment's path and line and the spec requirement it contradicts; do not then name that comment under the notes heading as a documented limit whose revisit condition is not met.",
  ];
}

const INCOMPLETE_SEARCH_NOTE =
  "reference search incomplete: the search failed partway, listed references may not be the whole tree";

function definitionsBlock(definitions: readonly TracedDefinition[]): string[] {
  if (definitions.length === 0) return [];
  const lines = ["", "Changed definitions and their references (facts from the diffs and git grep):"];
  for (const entry of definitions) {
    const shown = entry.references.length;
    const hidden = (entry.allReferences?.length ?? shown) - shown;
    if (shown === 0) {
      lines.push(
        `- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line} ${
          entry.searchIncomplete ? `(${INCOMPLETE_SEARCH_NOTE})` : "(no references found elsewhere)"
        }`,
      );
      continue;
    }
    lines.push(`- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line}, referenced at:`);
    for (const reference of entry.references) {
      lines.push(`  - ${reference.path}:${reference.line}`);
    }
    if (hidden > 0) lines.push(`  … and ${hidden} more references not shown.`);
    if (entry.searchIncomplete) lines.push(`  ${INCOMPLETE_SEARCH_NOTE}`);
  }
  lines.push(
    "For each listed reference, state in the report whether this change alters what that caller receives; when it does not, name the guard or check that prevents the effect.",
    "Report a definition as unused or dead only when the search above found no reference for it anywhere in the repository, including tests, fixtures, configuration, and string references; a definition the search lists with references is not unused, and your own narrower reading does not override the search.",
  );
  return lines;
}

const COMMAND_FACTS_EMPTY: ProjectCommandFacts = { commands: [], configFiles: [] };

export function commandsBlock(facts: ProjectCommandFacts): string[] {
  if (facts.commands.length === 0 && facts.configFiles.length === 0) return [];
  const unchangedDefinitions = facts.commands.some((command) => command.where.endsWith(" (unchanged)"));
  const lines = [
    "",
    unchangedDefinitions
      ? "Project commands (facts from the changed and unchanged definition files):"
      : "Project commands (facts from the changed files):",
  ];
  for (const command of facts.commands) {
    lines.push(`- ${command.command} (defined in ${command.where})`);
  }
  if (unchangedDefinitions) {
    lines.push(
      "These commands read the changed files although their definitions did not change; state for each whether the change can make it fail.",
    );
  }
  if (facts.configFiles.length > 0) {
    lines.push(`Changed build or configuration files: ${cappedConfigFiles(facts.configFiles).join(", ")}`);
  }
  if (facts.commands.length === 0) {
    lines.push("The commands themselves were not read; state whether the change can make the commands that read these files fail.");
  } else {
    lines.push("For each listed command, state in the report whether this change can make it fail.");
  }
  return lines;
}

function excludedBlock(excluded: readonly ReviewInput[]): string[] {
  if (excluded.length === 0) return [];
  return [
    "",
    "Excluded inputs (not reviewed):",
    ...excluded.map((input) => `- ${input.path} (${input.status}): ${input.excluded}`),
  ];
}

const SIDE_LABEL_RULE =
  "Patch sections are labeled by side: a staged section holds index positions (the state as staged), not current worktree lines, and its lines must not be presented as current worktree evidence; an unstaged section holds current worktree positions.";

function inputBlock(input: ReviewInput, omitted: boolean): string[] {
  if (omitted) {
    return [`- ${input.path}: patch omitted (total diff size limit); read the file with the read tool`, ""];
  }
  const lines = [`- ${input.path} (${input.status})`];
  if (input.patch !== null) {
    lines.push("", "```diff", input.patch.trimEnd(), "```", "");
  } else if (input.status === "untracked") {
    lines.push(
      ": the file is untracked, so it has no patch; read the file with the read tool, and if you do not read it, say so under the Not verified heading",
      "",
    );
  }
  return lines;
}

export function reviewPrompt(
  inputs: readonly ReviewInput[],
  commentLines: readonly AddedComment[],
  definitions: readonly TracedDefinition[],
  commands: ProjectCommandFacts = COMMAND_FACTS_EMPTY,
  commentRule = true,
  omitted: ReadonlySet<string> = new Set(),
): string {
  const reviewed = inputs.filter((input): input is ReviewInput & { excluded: null } => input.excluded === null);
  const excluded = inputs.filter((input): input is ReviewInput & { excluded: string } => input.excluded !== null);
  const lines = [
    "Review the current changes in this repository.",
    "Use only the read, glob, and grep tools. You have no write, edit, or shell access.",
    "",
    "Changed inputs:",
    SIDE_LABEL_RULE,
  ];
  for (const input of reviewed) {
    lines.push(...inputBlock(input, omitted.has(input.path)));
  }
  lines.push(...commentLinesBlock(commentRule ? commentLines : []));
  lines.push(...limitCandidatesBlock(commentRule ? candidateLimitComments(commentLines) : []));
  lines.push(...definitionsBlock(definitions));
  lines.push(...commandsBlock(commands));
  lines.push(...excludedBlock(excluded));
  lines.push("", ...reportRules(commentRule));
  return lines.join("\n");
}

export function batchReviewPrompt(
  batch: ReviewBatch,
  batchIndex: number,
  totalBatches: number,
  commentLines: readonly AddedComment[],
  definitions: readonly TracedDefinition[],
  excluded: readonly ReviewInput[],
  commands: ProjectCommandFacts = COMMAND_FACTS_EMPTY,
  commentRule = true,
): string {
  const paths = new Set(batch.inputs.map((input) => input.path));
  const lines = [
    "Review the current changes in this repository.",
    "Use only the read, glob, and grep tools. You have no write, edit, or shell access.",
    "",
    `The diff is split into ${totalBatches} batches; this is batch ${batchIndex} of ${totalBatches}. Review only the paths in this batch; other batches review the rest of the diff.`,
    "",
    "Changed inputs in this batch:",
    SIDE_LABEL_RULE,
  ];
  for (const input of batch.inputs) {
    lines.push(...inputBlock(input, batch.omitted.has(input.path)));
  }
  if (batch.context.length > 0) {
    lines.push("", "Changed definitions that paths in this batch reference, defined in other batches (context only; other batches review those files):");
    for (const entry of batch.context) {
      if (entry.patch === "") {
        lines.push(`- ${entry.name} at ${entry.path}: patch not carried (context size limit); read the file with the read tool if needed`);
        continue;
      }
      lines.push(`- ${entry.name} at ${entry.path}:`, "", "```diff", entry.patch.trimEnd(), "```");
      if (entry.truncated) lines.push("(the excerpt above was cut by the context size limit)");
    }
  }
  const batchComments = commentLines.filter((comment) => paths.has(comment.path));
  lines.push(...commentLinesBlock(commentRule ? batchComments : []));
  lines.push(...limitCandidatesBlock(commentRule ? candidateLimitComments(batchComments) : []));
  lines.push(...definitionsBlock(definitions.filter((entry) => paths.has(entry.definition.path))));
  lines.push(...commandsBlock(commands));
  lines.push(...excludedBlock(excluded));
  lines.push("", ...reportRules(commentRule));
  return lines.join("\n");
}
