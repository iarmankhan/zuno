import { describe, expect, it } from 'vitest';
import type { UIMessageChunk } from 'ai';
import {
  eventSequence,
  messageId,
  sessionId,
  userId,
  type AgentEvent,
} from '@zuno-ai/shared';
import type { EventRow } from '@zuno-ai/storage/interface';
import {
  eventsToChunks,
  frameAsSse,
  isTerminalEvent,
  translateEvent,
} from './index.js';

const SID = sessionId('session-1');
const MID = messageId('msg-1');
const CHILD = sessionId('session-child');

function row(seq: number, event: AgentEvent): EventRow {
  return {
    id: `evt-${String(seq)}`,
    sessionId: SID,
    sequence: eventSequence(seq),
    event,
    createdAt: new Date(),
  };
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of iter) out.push(x);
  return out;
}

describe('translateEvent — canonical v6 parts', () => {
  it('agent.run.created → start with messageMetadata', () => {
    const out = translateEvent({
      kind: 'agent.run.created',
      payload: {
        actor: { kind: 'user', userId: userId('u1') },
        promptPreview: 'hello world',
      },
    });
    expect(out).toEqual([
      {
        type: 'start',
        messageMetadata: {
          actor: { kind: 'user', userId: 'u1' },
          promptPreview: 'hello world',
        },
      },
    ]);
  });

  it('agent.turn.started → start-step', () => {
    expect(translateEvent({ kind: 'agent.turn.started', payload: { turnIndex: 3 } })).toEqual([
      { type: 'start-step' },
    ]);
  });

  it('text-* triple round-trips with the same id', () => {
    const id = 'tp1';
    expect(
      translateEvent({ kind: 'agent.message.text_start', payload: { turnIndex: 0, textPartId: id } }),
    ).toEqual([{ type: 'text-start', id }]);
    expect(
      translateEvent({
        kind: 'agent.message.token',
        payload: { turnIndex: 0, textPartId: id, delta: 'hi' },
      }),
    ).toEqual([{ type: 'text-delta', id, delta: 'hi' }]);
    expect(
      translateEvent({ kind: 'agent.message.text_end', payload: { turnIndex: 0, textPartId: id } }),
    ).toEqual([{ type: 'text-end', id }]);
  });

  it('agent.message.completed drops from wire', () => {
    expect(
      translateEvent({
        kind: 'agent.message.completed',
        payload: { messageId: MID, role: 'assistant', text: 'reconstructable' },
      }),
    ).toEqual([]);
  });

  it('agent.tool.called → tool-input-available with structured input', () => {
    expect(
      translateEvent({
        kind: 'agent.tool.called',
        payload: {
          toolCallId: 'tc_1',
          tool: 'bash',
          argsSummary: '{cmd:ls}',
          input: { cmd: 'ls' },
        },
      }),
    ).toEqual([
      { type: 'tool-input-available', toolCallId: 'tc_1', toolName: 'bash', input: { cmd: 'ls' } },
    ]);
  });

  it('agent.tool.called falls back to argsSummary when input is absent (legacy rows)', () => {
    expect(
      translateEvent({
        kind: 'agent.tool.called',
        payload: { toolCallId: 'tc_1', tool: 'bash', argsSummary: '{cmd:ls}' },
      }),
    ).toEqual([
      { type: 'tool-input-available', toolCallId: 'tc_1', toolName: 'bash', input: '{cmd:ls}' },
    ]);
  });

  it('agent.tool.completed (ok) → tool-output-available with structured output', () => {
    expect(
      translateEvent({
        kind: 'agent.tool.completed',
        payload: {
          toolCallId: 'tc_1',
          status: 'ok',
          summary: '32 bytes',
          output: { stdout: 'foo\n', exitCode: 0 },
        },
      }),
    ).toEqual([
      { type: 'tool-output-available', toolCallId: 'tc_1', output: { stdout: 'foo\n', exitCode: 0 } },
    ]);
  });

  it('agent.tool.completed (ok, legacy) falls back to summary', () => {
    expect(
      translateEvent({
        kind: 'agent.tool.completed',
        payload: { toolCallId: 'tc_1', status: 'ok', summary: '32 bytes' },
      }),
    ).toEqual([{ type: 'tool-output-available', toolCallId: 'tc_1', output: '32 bytes' }]);
  });

  it('agent.tool.completed (error) → tool-output-error with errorText', () => {
    expect(
      translateEvent({
        kind: 'agent.tool.completed',
        payload: { toolCallId: 'tc_1', status: 'error', summary: 'permission denied' },
      }),
    ).toEqual([{ type: 'tool-output-error', toolCallId: 'tc_1', errorText: 'permission denied' }]);
  });

  it('agent.run.completed → finish + carries finalMessageId/artifacts', () => {
    expect(
      translateEvent({
        kind: 'agent.run.completed',
        payload: { finalMessageId: MID, artifacts: ['/workspace/out.md'] },
      }),
    ).toEqual([
      {
        type: 'finish',
        finishReason: 'stop',
        messageMetadata: { finalMessageId: 'msg-1', artifacts: ['/workspace/out.md'] },
      },
    ]);
  });

  it('agent.run.failed → error chunk with reason as errorText', () => {
    expect(
      translateEvent({
        kind: 'agent.run.failed',
        payload: { reason: 'budget_exhausted', retryEligible: false },
      }),
    ).toEqual([{ type: 'error', errorText: 'budget_exhausted' }]);
  });
});

describe('translateEvent — Zuno-domain data-* parts', () => {
  it('agent.subagent.dispatched → data-zuno-subagent-dispatched', () => {
    expect(
      translateEvent({
        kind: 'agent.subagent.dispatched',
        payload: { childSessionId: CHILD, brief: 'analyze the failing test' },
      }),
    ).toEqual([
      {
        type: 'data-zuno-subagent-dispatched',
        data: { childSessionId: 'session-child', brief: 'analyze the failing test' },
      },
    ]);
  });

  it('agent.subagent.completed → data-zuno-subagent-completed', () => {
    expect(
      translateEvent({
        kind: 'agent.subagent.completed',
        payload: {
          childSessionId: CHILD,
          status: 'ok',
          artifactPath: '/workspace/result.md',
          oneLineNote: 'done',
        },
      }),
    ).toEqual([
      {
        type: 'data-zuno-subagent-completed',
        data: {
          childSessionId: 'session-child',
          status: 'ok',
          artifactPath: '/workspace/result.md',
          oneLineNote: 'done',
        },
      },
    ]);
  });

  it('agent.plan.updated → data-zuno-plan-updated', () => {
    expect(
      translateEvent({
        kind: 'agent.plan.updated',
        payload: { planPath: '/workspace/plan.md', checkboxesDone: 2, checkboxesTotal: 5 },
      }),
    ).toEqual([
      {
        type: 'data-zuno-plan-updated',
        data: { planPath: '/workspace/plan.md', checkboxesDone: 2, checkboxesTotal: 5 },
      },
    ]);
  });

  it('agent.run.waiting_on_children → data-zuno-waiting-on-children', () => {
    expect(
      translateEvent({
        kind: 'agent.run.waiting_on_children',
        payload: { childSessionIds: [CHILD] },
      }),
    ).toEqual([
      { type: 'data-zuno-waiting-on-children', data: { childSessionIds: ['session-child'] } },
    ]);
  });

  it('agent.run.warning rides as data-zuno-warning, NOT v6 error (which would terminate)', () => {
    expect(
      translateEvent({
        kind: 'agent.run.warning',
        payload: { reason: 'slow_provider', retryEligible: true },
      }),
    ).toEqual([
      { type: 'data-zuno-warning', data: { reason: 'slow_provider', retryEligible: true } },
    ]);
  });

  it('agent.run.cost_update → data-zuno-cost-update', () => {
    expect(
      translateEvent({
        kind: 'agent.run.cost_update',
        payload: { totalUsd: 0.12, tokensIn: 100, tokensOut: 50, sandboxSeconds: 12 },
      }),
    ).toEqual([
      {
        type: 'data-zuno-cost-update',
        data: { totalUsd: 0.12, tokensIn: 100, tokensOut: 50, sandboxSeconds: 12 },
      },
    ]);
  });

  it('agent.run.split → data-zuno-run-split', () => {
    expect(
      translateEvent({
        kind: 'agent.run.split',
        payload: { parentSessionId: SID, childSessionId: CHILD, summary: 'context overflow' },
      }),
    ).toEqual([
      {
        type: 'data-zuno-run-split',
        data: {
          parentSessionId: 'session-1',
          childSessionId: 'session-child',
          summary: 'context overflow',
        },
      },
    ]);
  });
});

describe('translateEvent — wire-only drops', () => {
  it('agent.run.lifecycle is observability-only', () => {
    expect(
      translateEvent({
        kind: 'agent.run.lifecycle',
        payload: { op: 'createWorkingCopy', durationMs: 1234, success: true },
      }),
    ).toEqual([]);
  });
});

describe('isTerminalEvent', () => {
  const cases: { event: AgentEvent; terminal: boolean }[] = [
    {
      event: {
        kind: 'agent.run.completed',
        payload: { finalMessageId: MID, artifacts: [] },
      },
      terminal: true,
    },
    {
      event: {
        kind: 'agent.run.failed',
        payload: { reason: 'unknown', retryEligible: false },
      },
      terminal: true,
    },
    {
      event: {
        kind: 'agent.run.split',
        payload: { parentSessionId: SID, childSessionId: CHILD, summary: '' },
      },
      terminal: true,
    },
    { event: { kind: 'agent.turn.started', payload: { turnIndex: 0 } }, terminal: false },
    {
      event: {
        kind: 'agent.run.warning',
        payload: { reason: 'x', retryEligible: false },
      },
      terminal: false,
    },
  ];
  it.each(cases)('$event.kind → terminal=$terminal', ({ event, terminal }) => {
    expect(isTerminalEvent(event)).toBe(terminal);
  });
});

describe('eventsToChunks — orchestration', () => {
  it('flattens multi-chunk events and stops on terminal', async () => {
    async function* src(): AsyncGenerator<EventRow> {
      yield row(1, {
        kind: 'agent.run.created',
        payload: {
          actor: { kind: 'user', userId: userId('u1') },
          promptPreview: 'hi',
        },
      });
      yield row(2, { kind: 'agent.turn.started', payload: { turnIndex: 0 } });
      yield row(3, {
        kind: 'agent.message.text_start',
        payload: { turnIndex: 0, textPartId: 't1' },
      });
      yield row(4, {
        kind: 'agent.message.token',
        payload: { turnIndex: 0, textPartId: 't1', delta: 'he' },
      });
      yield row(5, {
        kind: 'agent.message.token',
        payload: { turnIndex: 0, textPartId: 't1', delta: 'llo' },
      });
      yield row(6, {
        kind: 'agent.message.text_end',
        payload: { turnIndex: 0, textPartId: 't1' },
      });
      yield row(7, {
        kind: 'agent.run.completed',
        payload: { finalMessageId: MID, artifacts: [] },
      });
      // Should NOT be reached — terminal stops iteration.
      yield row(8, { kind: 'agent.turn.started', payload: { turnIndex: 99 } });
    }

    const chunks = await collect(eventsToChunks(src()));
    expect(chunks.map((c) => c.type)).toEqual([
      'start',
      'start-step',
      'text-start',
      'text-delta',
      'text-delta',
      'text-end',
      'finish',
    ]);
  });

  it('drops events that translate to []', async () => {
    async function* src(): AsyncGenerator<EventRow> {
      yield row(1, {
        kind: 'agent.run.lifecycle',
        payload: { op: 'createWorkingCopy', durationMs: 1, success: true },
      });
      yield row(2, {
        kind: 'agent.message.completed',
        payload: { messageId: MID, role: 'assistant', text: 'x' },
      });
      yield row(3, { kind: 'agent.turn.started', payload: { turnIndex: 1 } });
      yield row(4, {
        kind: 'agent.run.failed',
        payload: { reason: 'unknown', retryEligible: false },
      });
    }
    const chunks = await collect(eventsToChunks(src()));
    expect(chunks.map((c) => c.type)).toEqual(['start-step', 'error']);
  });
});

describe('frameAsSse — wire bytes', () => {
  it('frames each chunk as `data: <json>\\n\\n` and terminates with `[DONE]`', async () => {
    async function* src(): AsyncGenerator<UIMessageChunk> {
      yield { type: 'start-step' };
    }
    const wire = await collect(frameAsSse(src()));
    expect(wire).toEqual(['data: {"type":"start-step"}\n\n', 'data: [DONE]\n\n']);
  });
});
