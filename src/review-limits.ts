import type { ReviewInput } from "./review-selection.js";

export const REVIEW_TIMEOUT_MS = 600_000;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function delay(milliseconds: number): Promise<void> {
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
