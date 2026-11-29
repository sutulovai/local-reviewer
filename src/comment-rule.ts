import { boundedCheckoutRead, MAX_CONTENT_BYTES } from "./review-selection.js";

export const COMMENT_RULE_FILES = ["AGENTS.md", "CLAUDE.md", "GEMINI.md"];

const REASON_PHRASES = [
  "reason tag",
  "must say why",
  "states why",
  "why it exists",
  "no comment",
  "comments are not allowed",
];

export function requiresCommentReason(text: string): boolean {
  const lowered = text.toLowerCase();
  return lowered.includes("comment") && REASON_PHRASES.some((phrase) => lowered.includes(phrase));
}

export async function commentRulePresent(directory: string): Promise<boolean> {
  for (const name of COMMENT_RULE_FILES) {
    const result = await boundedCheckoutRead(directory, name, MAX_CONTENT_BYTES);
    if (result.kind === "content" && requiresCommentReason(result.content)) return true;
  }
  return false;
}
