import { describe, expect, it } from 'vitest';
import { formatEvent } from './event-formatter.js';

describe('formatEvent', () => {
  it('renders message.completed with summary', () => {
    const r = formatEvent({
      kind: 'agent.message.completed',
      payload: { messageId: 'm1', role: 'assistant', contentSummary: 'Inspecting tests.' },
    });
    expect(r?.line).toContain('Inspecting tests.');
    expect(r?.terminal).toBeNull();
  });

  it('renders tool.called with tool name and args summary', () => {
    const r = formatEvent({
      kind: 'agent.tool.called',
      payload: { toolCallId: 'tc1', tool: 'glob', argsSummary: '{"pattern":"*.ts"}' },
    });
    expect(r?.line).toContain('glob');
    expect(r?.line).toContain('*.ts');
  });

  it('renders tool.completed with status tag', () => {
    const ok = formatEvent({
      kind: 'agent.tool.completed',
      payload: { toolCallId: 'tc1', status: 'ok', summary: '5 files' },
    });
    expect(ok?.line).toContain('[ok]');
    expect(ok?.line).toContain('5 files');

    const errR = formatEvent({
      kind: 'agent.tool.completed',
      payload: { toolCallId: 'tc1', status: 'error', summary: 'sandbox unavailable' },
    });
    expect(errR?.line).toContain('[err]');
  });

  it('renders run.completed as terminal', () => {
    const r = formatEvent({
      kind: 'agent.run.completed',
      payload: { finalMessageId: 'm2', artifacts: [] },
    });
    expect(r?.terminal).toBe('completed');
  });

  it('renders run.failed as terminal with reason', () => {
    const r = formatEvent({
      kind: 'agent.run.failed',
      payload: { reason: 'budget_exhausted', retryEligible: false },
    });
    expect(r?.terminal).toBe('failed');
    expect(r?.line).toContain('budget_exhausted');
  });

  it('renders cost_update with token counts', () => {
    const r = formatEvent({
      kind: 'agent.run.cost_update',
      payload: { totalUsd: 0, tokensIn: 1500, tokensOut: 200, sandboxSeconds: 0 },
    });
    expect(r?.line).toContain('1500');
    expect(r?.line).toContain('200');
  });

  it('returns null for unknown event kinds', () => {
    expect(formatEvent({ kind: 'agent.unknown.event', payload: {} })).toBeNull();
  });

  it('handles malformed payloads without throwing', () => {
    const r = formatEvent({ kind: 'agent.tool.called', payload: null });
    expect(r).not.toBeNull();
    expect(r?.line).toContain('tool');
  });
});
