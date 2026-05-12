import { describe, expect, it } from 'vitest';
import { formatChunk, newFormatterState, type ZunoUIMessageChunk } from './event-formatter.js';

describe('formatChunk', () => {
  it('buffers text deltas across text-start/-delta/-end and emits one [msg] line', () => {
    const state = newFormatterState();
    expect(formatChunk(state, { type: 'text-start', id: 't1' })).toBeNull();
    expect(formatChunk(state, { type: 'text-delta', id: 't1', delta: 'Inspecting' })).toBeNull();
    expect(formatChunk(state, { type: 'text-delta', id: 't1', delta: ' tests.' })).toBeNull();
    const ended = formatChunk(state, { type: 'text-end', id: 't1' });
    expect(ended?.line).toBe('[msg] Inspecting tests.');
    expect(ended?.terminal).toBeNull();
  });

  it('drops empty text parts (tool-only turns)', () => {
    const state = newFormatterState();
    expect(formatChunk(state, { type: 'text-start', id: 't1' })).toBeNull();
    expect(formatChunk(state, { type: 'text-end', id: 't1' })).toBeNull();
  });

  it('renders tool-input-available with name + structured input', () => {
    const state = newFormatterState();
    const r = formatChunk(state, {
      type: 'tool-input-available',
      toolCallId: 'tc1',
      toolName: 'glob',
      input: { pattern: '*.ts' },
    });
    expect(r?.line).toContain('[tool]');
    expect(r?.line).toContain('glob');
    expect(r?.line).toContain('*.ts');
  });

  it('renders tool-output-available as [ok] with output', () => {
    const state = newFormatterState();
    const r = formatChunk(state, {
      type: 'tool-output-available',
      toolCallId: 'tc1',
      output: '5 files',
    });
    expect(r?.line).toContain('[ok]');
    expect(r?.line).toContain('5 files');
  });

  it('renders tool-output-error as [err]', () => {
    const state = newFormatterState();
    const r = formatChunk(state, {
      type: 'tool-output-error',
      toolCallId: 'tc1',
      errorText: 'sandbox unavailable',
    });
    expect(r?.line).toContain('[err]');
    expect(r?.line).toContain('sandbox unavailable');
  });

  it('renders finish as terminal=completed', () => {
    const state = newFormatterState();
    const r = formatChunk(state, { type: 'finish' });
    expect(r?.terminal).toBe('completed');
  });

  it('renders error chunk as terminal=failed with errorText', () => {
    const state = newFormatterState();
    const r = formatChunk(state, { type: 'error', errorText: 'budget_exhausted' });
    expect(r?.terminal).toBe('failed');
    expect(r?.line).toContain('budget_exhausted');
  });

  it('renders data-zuno-cost-update with token counts', () => {
    const state = newFormatterState();
    const chunk: ZunoUIMessageChunk = {
      type: 'data-zuno-cost-update',
      data: { totalUsd: 0, tokensIn: 1500, tokensOut: 200, sandboxSeconds: 0 },
    };
    const r = formatChunk(state, chunk);
    expect(r?.line).toContain('1500');
    expect(r?.line).toContain('200');
  });

  it('renders data-zuno-warning as [warn]', () => {
    const state = newFormatterState();
    const chunk: ZunoUIMessageChunk = {
      type: 'data-zuno-warning',
      data: { reason: 'slow_provider', retryEligible: true },
    };
    const r = formatChunk(state, chunk);
    expect(r?.line).toContain('[warn]');
    expect(r?.line).toContain('slow_provider');
  });

  it('returns null for framing/unknown chunks', () => {
    const state = newFormatterState();
    expect(formatChunk(state, { type: 'finish-step' })).toBeNull();
    expect(formatChunk(state, { type: 'abort' })).toBeNull();
  });
});
