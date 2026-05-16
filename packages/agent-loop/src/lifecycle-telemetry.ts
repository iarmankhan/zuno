// Sandbox lifecycle telemetry (#51).
//
// Wraps a lifecycle op (createWorkingCopy / pause / resume / archive /
// restore / destroy) with timing capture + an `agent.run.lifecycle`
// event so observability has measured cold-start / pause / resume /
// archive / restore numbers. The chat-bot bridge ignores these events
// (UI noise); they're consumed by the dashboard + Langfuse traces +
// `docs/sandbox-daytona-fitness.md` numbers.

import type { Result } from 'neverthrow';
import type { SessionId } from '@zuno-ai/shared';
import type { Storage } from '@zuno-ai/storage/interface';

export type LifecycleOp =
  | 'createWorkingCopy'
  | 'pauseWorkingCopy'
  | 'resumeWorkingCopy'
  | 'archiveWorkingCopy'
  | 'restoreFromArchive'
  | 'destroyWorkingCopy';

/**
 * Time `fn` and emit one `agent.run.lifecycle` event with the measured
 * duration + success flag. The event lands BEFORE we return the result
 * so even if the caller throws on a Result.err, the telemetry is
 * persisted. Errors from `appendEvent` itself are swallowed — the
 * lifecycle op's outcome is the only thing the caller cares about.
 */
export async function timedLifecycle<T extends Result<unknown, unknown>>(
  storage: Storage,
  sessionId: SessionId,
  op: LifecycleOp,
  fn: () => Promise<T>,
): Promise<T> {
  const start = Date.now();
  let result: T;
  let success = false;
  try {
    result = await fn();
    success = result.isOk();
    return result;
  } finally {
    const durationMs = Date.now() - start;
    try {
      await storage.appendEvent({
        sessionId,
        event: {
          kind: 'agent.run.lifecycle',
          payload: { op, durationMs, success },
        },
      });
    } catch {
      // Telemetry failure must not surface as a lifecycle failure.
      // Swallow + continue.
    }
  }
}
