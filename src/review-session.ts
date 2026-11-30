import {
  CLEANUP_RECOVERY_ATTEMPTS,
  delay,
  errorMessage,
  INTERRUPT_TIMEOUT_MS,
  REMOVE_TIMEOUT_MS,
} from "./review-limits.js";

export type ChildSessionModel = { readonly id: string; readonly providerID: string; readonly variant?: string };

export function childSessionModel(
  sessionInfo: { readonly model?: ChildSessionModel } | undefined,
): ChildSessionModel | undefined {
  return sessionInfo?.model;
}

export function reviewedByLine(model: ChildSessionModel | undefined): string {
  return model === undefined
    ? "Reviewed by the host default model, which is not recorded, in a read-only session."
    : `Reviewed by ${model.providerID}/${model.id} in a read-only session.`;
}

export type TerminalTurn =
  | { readonly kind: "report"; readonly text: string }
  | { readonly kind: "empty" }
  | { readonly kind: "failed"; readonly status: string };

export function failedTurn(status: string): TerminalTurn {
  return { kind: "failed", status };
}

type AssistantMessage = {
  readonly type?: string;
  readonly finish?: string;
  readonly error?: unknown;
  readonly content?: readonly { readonly type?: string; readonly text?: string }[];
};

function messageText(content: AssistantMessage["content"]): string {
  return (content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

function structuredErrorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error === "object" && error !== null) {
    const structured = error as { type?: unknown; message?: unknown };
    if (typeof structured.message === "string") {
      const type = typeof structured.type === "string" ? `${structured.type}: ` : "";
      return `${type}${structured.message}`;
    }
    return JSON.stringify(error);
  }
  return String(error);
}

function failedTerminalStatus(finish: string | undefined, error: unknown): string {
  const detail =
    error === undefined || error === null
      ? `finish=${String(finish)}`
      : `finish=${String(finish)}, error=${structuredErrorText(error)}`;
  return `child session terminal response failed (${detail})`;
}

export function terminalTurn(messages: readonly unknown[]): TerminalTurn {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as AssistantMessage | undefined;
    if (message?.type !== "assistant") continue;
    if (message.finish === "error" || message.error !== undefined) {
      return failedTurn(failedTerminalStatus(message.finish, message.error));
    }
    const text = messageText(message.content);
    return text === "" ? { kind: "empty" } : { kind: "report", text };
  }
  return { kind: "empty" };
}

export interface ReviewSessionApi {
  prompt(input: { sessionID: string; text: string }): Promise<unknown>;
  wait(input: { sessionID: string }): Promise<unknown>;
  context(input: { sessionID: string }): Promise<unknown[]>;
}

export function promptTurn(session: ReviewSessionApi, sessionID: string, text: string): Promise<TerminalTurn> {
  const answer = async (): Promise<TerminalTurn> => {
    await session.prompt({ sessionID, text });
    await session.wait({ sessionID });
    return terminalTurn(await session.context({ sessionID }));
  };
  return answer().catch((error: unknown) => failedTurn(`child session request failed: ${errorMessage(error)}`));
}

export type BoundedTurn =
  | { readonly kind: "turn"; readonly turn: TerminalTurn }
  | { readonly kind: "timeout" }
  | { readonly kind: "cancelled" };

export type BoundedCall<T> =
  | { readonly kind: "done"; readonly value: T }
  | { readonly kind: "rejected"; readonly error: unknown }
  | { readonly kind: "timeout" }
  | { readonly kind: "cancelled" };

function abortOutcome<T>(signal: AbortSignal | undefined): Promise<BoundedCall<T>> {
  if (signal === undefined) return new Promise(() => {});
  if (signal.aborted) return Promise.resolve({ kind: "cancelled" });
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve({ kind: "cancelled" }), { once: true });
  });
}

export async function boundedCall<T>(
  call: Promise<T>,
  timeoutMs: number,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
  signal?: AbortSignal,
): Promise<BoundedCall<T>> {
  const settled: Promise<BoundedCall<T>> = call.then(
    (value): BoundedCall<T> => ({ kind: "done", value }),
    (error): BoundedCall<T> => ({ kind: "rejected", error }),
  );
  const timedOut: Promise<BoundedCall<T>> = sleep(timeoutMs).then(
    (): BoundedCall<T> => ({ kind: "timeout" }),
  );
  return Promise.race([settled, timedOut, abortOutcome<T>(signal)]);
}

export async function boundedTurn(
  turn: Promise<TerminalTurn>,
  timeoutMs: number,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
  signal?: AbortSignal,
): Promise<BoundedTurn> {
  const outcome = await boundedCall(turn, timeoutMs, sleep, signal);
  if (outcome.kind === "timeout") return { kind: "timeout" };
  if (outcome.kind === "cancelled") return { kind: "cancelled" };
  if (outcome.kind === "rejected") {
    return { kind: "turn", turn: failedTurn(`child session request failed: ${errorMessage(outcome.error)}`) };
  }
  return { kind: "turn", turn: outcome.value };
}

export interface ChildControls {
  interrupt(input: { sessionID: string }): Promise<unknown>;
  remove(input: { sessionID: string }): Promise<unknown>;
}

export interface CleanupResult {
  readonly quiescent: boolean;
  readonly removed: boolean;
  readonly attempts: number;
}

export async function boundedInterrupt(
  controls: ChildControls,
  sessionID: string,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<boolean> {
  for (let attempt = 0; attempt <= CLEANUP_RECOVERY_ATTEMPTS; attempt += 1) {
    const outcome = await boundedCall(controls.interrupt({ sessionID }), INTERRUPT_TIMEOUT_MS, sleep);
    if (outcome.kind === "done") return true;
  }
  return false;
}

export async function stopAndRemove(
  controls: ChildControls,
  sessionID: string,
  needsStop: boolean,
  sleep: (milliseconds: number) => Promise<unknown> = delay,
): Promise<CleanupResult> {
  const quiescent = needsStop ? await boundedInterrupt(controls, sessionID, sleep) : true;
  let attempts = 0;
  let removed = false;
  while (attempts <= CLEANUP_RECOVERY_ATTEMPTS) {
    attempts += 1;
    const outcome = await boundedCall(controls.remove({ sessionID }), REMOVE_TIMEOUT_MS, sleep);
    if (outcome.kind === "done") {
      removed = true;
      break;
    }
  }
  return { quiescent, removed, attempts };
}

export function mayReleaseProtection(cleanup: CleanupResult): boolean {
  return cleanup.removed || cleanup.quiescent || cleanup.attempts > CLEANUP_RECOVERY_ATTEMPTS;
}

export function unconfirmedRemovalLine(sessionID: string, cleanup: CleanupResult): string {
  const stopState = cleanup.quiescent
    ? "The child was interrupted and is not running."
    : "The child was not confirmed interrupted and may still be running.";
  return (
    `Removal of child session ${sessionID} is unconfirmed after ${cleanup.attempts} bounded removal attempts; ` +
    `the review is not confirmed stopped. ${stopState} ` +
    "Recovery: remove the child session via the host; the shell guard was released so commands run again."
  );
}
