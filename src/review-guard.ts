const READ_ONLY_TOOLS = new Set(["read", "glob", "grep"]);

export const GUARD_MESSAGE = "Blocked by local-reviewer: this session is read-only.";

export function reviewToolViolation(tool: string, isReviewSession: boolean): string | null {
  if (!isReviewSession || READ_ONLY_TOOLS.has(tool)) return null;
  return `${GUARD_MESSAGE} tool '${tool}' is not allowed.`;
}
