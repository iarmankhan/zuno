import type { FailureReason, SessionId } from '@zuno/shared';
import type { AgentLoopDeps } from './deps.js';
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
}
