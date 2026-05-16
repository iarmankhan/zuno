// Library-friendly multi-turn driver. `runTurn` advances a session by
// one assistant turn; embedded callers (Kepler's adapter, evals, tests)
// want a synchronous run-to-completion helper that doesn't reach for
// the worker's heartbeat polling. This is that helper — pure
// `runTurn` calls in a loop until outcome is terminal.
//
// The hosted gateway path keeps using `apps/api-gateway/src/worker.ts`
// (heartbeat-claim, lifecycle janitor). This helper is for in-process
// callers that own the session end-to-end.

import { err, ok, type Result } from 'neverthrow';
import type { SessionId } from '@zuno-ai/shared';
import type {
  AgentLoop,
  RunTurnOutput,
  TurnError,
  TurnOutcome,
} from './loop.js';

export interface RunToTerminalOptions {
  /**
   * Wall-clock deadline (ms since epoch). When set, the driver checks
   * before each `runTurn` call and short-circuits with a
   * `deadline_exceeded` error if exceeded. The current turn (if any)
   * is allowed to finish — the abort plumbing for an in-flight turn
   * lives inside the loop itself.
   */
  readonly deadlineAtMs?: number;
  /**
   * Optional per-turn observer. Called after every successful
   * `runTurn` with the raw output, regardless of outcome. Useful for
   * surfacing iteration progress to the embedder without subscribing
   * to the storage event stream.
   */
  readonly onTurn?: (out: RunTurnOutput) => void;
}

export type RunToTerminalError = TurnError | { readonly kind: 'deadline_exceeded' };

export interface RunToTerminalResult {
  /**
   * The terminal outcome. For embedded one-shot callers, `split` and
   * `waiting` are surfaced as terminal — the embedded adapter is not
   * expected to drive context-overflow recovery or sub-agent fan-out.
   * Apps that DO want to handle those should keep calling `runTurn`
   * directly.
   */
  readonly outcome: Exclude<TurnOutcome, { readonly kind: 'continue' }>;
  /** Number of `runTurn` invocations made (one per assistant turn). */
  readonly iterations: number;
}

/**
 * Drive a session to a terminal outcome by calling `loop.runTurn`
 * repeatedly. Returns the first non-`continue` outcome.
 *
 * Embedding contract: the caller owns the session lifecycle (creation,
 * initial user message, final harvest of messages/artifacts). This
 * helper only advances the loop.
 */
export async function runToTerminal(
  loop: AgentLoop,
  sessionId: SessionId,
  options: RunToTerminalOptions = {},
): Promise<Result<RunToTerminalResult, RunToTerminalError>> {
  let iterations = 0;
  for (;;) {
    if (options.deadlineAtMs !== undefined && Date.now() > options.deadlineAtMs) {
      return err({ kind: 'deadline_exceeded' });
    }
    const r = await loop.runTurn({ sessionId });
    if (!r.isOk()) return err(r.error);
    iterations += 1;
    options.onTurn?.(r.value);
    const outcome = r.value.outcome;
    if (outcome.kind !== 'continue') {
      return ok({ outcome, iterations });
    }
  }
}
