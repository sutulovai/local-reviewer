import type { TracedDefinition } from "./changed-definitions.js";
import type { AddedComment } from "./comment-lines.js";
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

export function reviewPrompt(
  inputs: readonly ReviewInput[],
  commentLines: readonly AddedComment[],
  definitions: readonly TracedDefinition[],
): string {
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
  if (definitions.length > 0) {
    lines.push("", "Changed definitions and their references (facts from the diffs and git grep):");
    for (const entry of definitions) {
      if (entry.references.length === 0) {
        lines.push(`- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line} (no references found elsewhere)`);
        continue;
      }
      lines.push(`- ${entry.definition.name} at ${entry.definition.path}:${entry.definition.line}, referenced at:`);
      for (const reference of entry.references) {
        lines.push(`  - ${reference.path}:${reference.line}`);
      }
    }
    lines.push(
      "For each listed reference, state in the report whether this change alters what that caller receives; when it does not, name the guard or check that prevents the effect.",
    );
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
    "- Open with a one-line verdict.",
    "- Number every finding in one sequence from 1 across the whole review, without restarting between groups of work.",
    "- Each finding with path, line, trigger (the condition that fires the defect), expected behavior, and actual behavior, stated in one or two sentences.",
    `- A finding states behavior that is wrong for a concrete caller or input: name the caller or input and the wrong outcome it receives. A statement of correct behavior, a hardening idea with no current wrong outcome, or a style remark is not a finding: put it under a "## ${NOT_FINDINGS_HEADING_TEXT}" heading and never number it.`,
    "- Follow affected callers and consumers outside the diff when needed to establish impact, and cite the evidence you found.",
    `- End the report with a "## ${NOT_VERIFIED_HEADING_TEXT}" heading listing what you could not verify and why; do not present unverifiable claims as findings.`,
    "- Also report, with path and line, every comment the change adds that does not say why it exists (a workaround, an external-system constraint, an invariant, or an incident reference); phrase each such finding as a comment without a stated reason. Do not report comments that do say why.",
    "- Write no comments yourself.",
  );
  return lines.join("\n");
}
