import { describe, expect, it } from 'vitest';
import { messageId, sessionId, userId } from '@zuno-ai/shared';
import { renderEvent, RUN_FAILED_USER_MESSAGE, type ThreadPost } from '../src/index.js';
import type { AgentEvent, FailureReason } from '@zuno-ai/shared';

describe('renderEvent — agent event → thread post mapping', () => {
  it('agent.message.completed → text post with assistant reply', () => {
    const ev: AgentEvent = {
      kind: 'agent.message.completed',
      payload: {
        messageId: messageId('00000000-0000-7000-8000-000000000001'),
        role: 'assistant',
        text: 'Edited foo.js, tests pass.',
      },
    };
    expect(renderEvent(ev)).toEqual<ThreadPost>({
      kind: 'text',
      text: 'Edited foo.js, tests pass.',
    });
    expect(renderEvent(ev, 'quiet')).toEqual<ThreadPost>({
      kind: 'text',
      text: 'Edited foo.js, tests pass.',
    });
  });

  it('agent.message.completed with empty text → null in both modes (v6 tool-call-only turn; Slack rejects no_text)', () => {
    const ev: AgentEvent = {
      kind: 'agent.message.completed',
      payload: {
        messageId: messageId('00000000-0000-7000-8000-000000000099'),
        role: 'assistant',
        text: '',
      },
    };
    expect(renderEvent(ev)).toBeNull();
    expect(renderEvent(ev, 'quiet')).toBeNull();
  });

  it('agent.message.completed with whitespace-only text → null in both modes', () => {
    const ev: AgentEvent = {
      kind: 'agent.message.completed',
      payload: {
        messageId: messageId('00000000-0000-7000-8000-0000000000a0'),
        role: 'assistant',
        text: '   \n\t  ',
      },
    };
    expect(renderEvent(ev)).toBeNull();
    expect(renderEvent(ev, 'quiet')).toBeNull();
  });

  it('agent.tool.completed → tool_completed post (status + summary preserved)', () => {
    const ev: AgentEvent = {
      kind: 'agent.tool.completed',
      payload: { toolCallId: 'c1', status: 'error', summary: 'exit 1: bad' },
    };
    const out = renderEvent(ev);
    expect(out?.kind).toBe('tool_completed');
    if (out?.kind === 'tool_completed') {
      expect(out.status).toBe('error');
      expect(out.summary).toBe('exit 1: bad');
    }
    expect(renderEvent(ev, 'quiet')).toBeNull();
  });

  it('agent.plan.updated → plan_card post with checkbox counts', () => {
    const ev: AgentEvent = {
      kind: 'agent.plan.updated',
      payload: { planPath: 'docs/plan.md', checkboxesDone: 2, checkboxesTotal: 5 },
    };
    expect(renderEvent(ev)).toEqual<ThreadPost>({
      kind: 'plan_card',
      planPath: 'docs/plan.md',
      checkboxesDone: 2,
      checkboxesTotal: 5,
    });
    expect(renderEvent(ev, 'quiet')).toBeNull();
  });

  it('agent.run.completed → null in both verbose and quiet (final message already rendered)', () => {
    const ev: AgentEvent = {
      kind: 'agent.run.completed',
      payload: { finalMessageId: messageId('00000000-0000-7000-8000-0000000000aa'), artifacts: [] },
    };
    expect(renderEvent(ev)).toBeNull();
    expect(renderEvent(ev, 'quiet')).toBeNull();
  });

  // One spec per FailureReason. The Record<FailureReason, string> over
  // RUN_FAILED_USER_MESSAGE means TS catches missing keys at compile
  // time; this loop catches behavioral regressions at runtime if the
  // mapping ever drifts from the table.
  const FAILURE_REASONS: readonly FailureReason[] = [
    'budget_exhausted',
    'rate_limited',
    'billing_exhausted',
    'model_failed',
    'sandbox_unrecoverable',
    'auth_revoked',
    'auth_rotation_pending',
    'context_overflow_unrecoverable',
    'cancelled_by_user',
    'cancelled_by_admin',
    'unknown',
  ];

  for (const reason of FAILURE_REASONS) {
    it(`agent.run.failed{${reason}} → run_failed with the table's userMessage`, () => {
      const ev: AgentEvent = {
        kind: 'agent.run.failed',
        payload: { reason, retryEligible: false },
      };
      const out = renderEvent(ev);
      expect(out?.kind).toBe('run_failed');
      if (out?.kind === 'run_failed') {
        expect(out.reason).toBe(reason);
        expect(out.userMessage).toBe(RUN_FAILED_USER_MESSAGE[reason]);
        expect(out.userMessage.length).toBeGreaterThan(0);
      }
      const quiet = renderEvent(ev, 'quiet');
      expect(quiet?.kind).toBe('run_failed');
    });
  }

  it('agent.turn.started → typing (re-asserts the indicator each turn)', () => {
    const ev: AgentEvent = { kind: 'agent.turn.started', payload: { turnIndex: 3 } };
    expect(renderEvent(ev)).toEqual<ThreadPost>({ kind: 'typing' });
    expect(renderEvent(ev, 'quiet')).toEqual<ThreadPost>({ kind: 'typing' });
  });

  it('agent.tool.called for bash → tool_called text post; other tools stay silent', () => {
    const bash: AgentEvent = {
      kind: 'agent.tool.called',
      payload: { toolCallId: 'c1', tool: 'bash', argsSummary: '{"command":"npm test"}' },
    };
    const out = renderEvent(bash);
    expect(out?.kind).toBe('tool_called');
    if (out?.kind === 'tool_called') {
      expect(out.tool).toBe('bash');
      expect(out.argsSummary).toBe('{"command":"npm test"}');
    }

    // Non-bash tools should NOT render — read/write/edit/glob/fetch are
    // too chatty for a chat thread.
    for (const tool of ['read', 'write', 'edit', 'glob', 'fetch'] as const) {
      const ev: AgentEvent = {
        kind: 'agent.tool.called',
        payload: { toolCallId: 'c1', tool, argsSummary: '{}' },
      };
      expect(renderEvent(ev), `tool=${tool} should be silent`).toBeNull();
      expect(renderEvent(ev, 'quiet'), `tool=${tool} should stay silent in quiet`).toBeNull();
    }
    expect(renderEvent(bash, 'quiet')).toBeNull();
  });

  it('observability-only events return null (no thread spam)', () => {
    void userId;
    void sessionId;
    const skipKinds: AgentEvent[] = [
      { kind: 'agent.message.token', payload: { turnIndex: 0, textPartId: 't1', delta: 'hi' } },
      {
        kind: 'agent.run.cost_update',
        payload: { totalUsd: 0, tokensIn: 1, tokensOut: 1, sandboxSeconds: 0 },
      },
      { kind: 'agent.run.warning', payload: { reason: 'slow', retryEligible: false } },
    ];
    for (const ev of skipKinds) {
      expect(renderEvent(ev), `${ev.kind} should not render to a thread post`).toBeNull();
      expect(renderEvent(ev, 'quiet'), `${ev.kind} should not render to a quiet thread post`).toBeNull();
    }
  });
});
