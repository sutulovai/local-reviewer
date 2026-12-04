import type { ReviewInput } from "./review-selection.js";

export const REVIEW_TIMEOUT_MS = 1_200_000;

export const CREATE_TIMEOUT_MS = 30_000;

export const INTERRUPT_TIMEOUT_MS = 10_000;

export const REMOVE_TIMEOUT_MS = 10_000;

export const LATE_CREATE_WAIT_MS = 30_000;

export const CLEANUP_RECOVERY_ATTEMPTS = 3;

export const CANCELLED_REVIEW_HEADLINE = "Review cancelled: the caller aborted the request.";

export const ABORT_DETAIL = "the caller aborted the review";

export const REVIEW_FAILURE_ADVICE =
  "Do not review or trace the changes yourself; report this failure to the user instead.";

export function emptyReviewResult(): { readonly content: string } {
  return {
    content: `Review produced no report. Check that a model is configured for this location. ${REVIEW_FAILURE_ADVICE}`,
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds).unref();
  });
}

export function abortedReviewResult(
  headline: string,
  inputs: readonly ReviewInput[],
  coverage?: string,
): { readonly content: string } {
  const lines = [...(coverage === undefined ? [] : [coverage]), headline, "Inputs the review was going to cover:"];
  for (const input of inputs) {
    lines.push(`- ${input.path} (${input.status})`);
  }
  lines.push(REVIEW_FAILURE_ADVICE);
  return { content: lines.join("\n") };
}
