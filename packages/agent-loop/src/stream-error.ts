import type { FailureReason, SessionId } from '@zuno-ai/shared';
import { resolveWorkspaceController, type AgentLoopDeps } from './deps.js';
import { timedLifecycle } from './lifecycle-telemetry.js';
import { notifyParentOfChildTerminal } from './loop-resume.js';

/**
 * Map a free-form error message to a FailureReason. We sniff well-known
 * Anthropic error shapes (rate-limit / billing) before falling back to
 * `model_failed`. The original message still lands in agent_sessions.end_reason
 * for debugging via the `detail` parameter passed to `markFailed`.
 */
export function classifyStreamError(message: string): FailureReason {
  const m = message.toLowerCase();
  if (m.includes('rate limit') || m.includes('rate_limit') || m.includes('429') || m.includes('too many requests')) {
    return 'rate_limited';
  }
  if (m.includes('billing') || m.includes('credit balance') || m.includes('quota exceeded')) {
    return 'billing_exhausted';
  }
  if (
    m.includes('401') ||
    ((m.includes('auth') || m.includes('api key') || m.includes('api_key')) &&
      (m.includes('expired') || m.includes('revoked') || m.includes('invalid')))
  ) {
    return 'auth_revoked';
  }
  if (m.includes('context length') || m.includes('context window') || m.includes('maximum context')) {
    return 'context_overflow_unrecoverable';
  }
  return 'model_failed';
}

export function isRetryable(reason: FailureReason): boolean {
  return reason === 'rate_limited' || reason === 'auth_rotation_pending';
}

export async function markFailed(
  deps: AgentLoopDeps,
  sessionId: SessionId,
  reason: FailureReason,
  detail: string,
): Promise<void> {
  await deps.storage.updateSessionState(sessionId, { kind: 'failed', reason: detail });
  await deps.storage.appendEvent({
    sessionId,
    event: {
      kind: 'agent.run.failed',
      payload: { reason, retryEligible: isRetryable(reason) },
    },
  });
  await notifyParentOfChildTerminal(deps.storage, sessionId, 'failed', null, detail.slice(0, 200));
  await forceDestroyOnFailure(deps, sessionId);
}

/**
 * Destroy the sandbox working copy attached to a session that's hit a
 * terminal failure or budget exhaustion (#51). Renamed from
 * `cleanupTerminalWorkingCopy` — completion no longer destroys; the
 * lifecycle janitor handles idle/paused/archived/destroyed transitions
 * on its own schedule. Only failure paths call this directly.
 *
 * Safe to call on any session: returns early when the session is a child
 * (parent still owns the working copy) or when no working copy is
 * attached. Errors are swallowed + logged — a terminal session must not
 * fail to terminate because the sandbox vendor is having a moment.
 *
 * Splits: a split-derived session has `parent_session_id` set and inherits
 * the parent's working copy; the parent_session_id check covers that case
 * too. The original parent's terminal call destroys the WC after the split
 * chain naturally ends.
 */
export async function forceDestroyOnFailure(
  deps: AgentLoopDeps,
  sessionId: SessionId,
): Promise<void> {
  const r = await deps.storage.getSession(sessionId);
  if (!r.isOk()) return;
  const s = r.value;
  if (s.parentSessionId !== null) return;
  if (s.workingCopyId === null) return;
  const wcId = s.workingCopyId;
  const controller = resolveWorkspaceController(deps);
  const destroy = await timedLifecycle(deps.storage, sessionId, 'destroyWorkingCopy', () =>
    controller.destroyWorkingCopy(wcId),
  );
  if (!destroy.isOk()) {
    console.warn(
      `[zuno/agent-loop] destroyWorkingCopy failed for session=${String(sessionId)}: ${JSON.stringify(destroy.error)}`,
    );
    return;
  }
  // Flip workspace_state to 'destroyed' + clear working_copy_id so the
  // next follow-up triggers a fresh provision (#51 resilience guarantee).
  await deps.storage.setWorkspaceState(sessionId, 'destroyed', null, null);
}
