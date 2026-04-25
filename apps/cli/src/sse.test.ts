import { describe, expect, it } from 'vitest';
import { parseSSE } from './sse.js';

function streamFromChunks(chunks: readonly string[]): ReadableStreamDefaultReader<Uint8Array> {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return stream.getReader();
}

async function collect(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const out: { event: string; data: string; id: string | null }[] = [];
  for await (const m of parseSSE(reader)) out.push({ event: m.event, data: m.data, id: m.id });
  return out;
}

describe('parseSSE', () => {
  it('parses a single event', async () => {
    const reader = streamFromChunks([
      'id: 1\nevent: agent.run.created\ndata: {"foo":1}\n\n',
    ]);
    const msgs = await collect(reader);
    expect(msgs).toEqual([{ event: 'agent.run.created', data: '{"foo":1}', id: '1' }]);
  });

  it('parses multiple events', async () => {
    const reader = streamFromChunks([
      'event: a\ndata: x\n\nevent: b\ndata: y\n\n',
    ]);
    const msgs = await collect(reader);
    expect(msgs.map((m) => m.event)).toEqual(['a', 'b']);
  });

  it('handles split chunks across event boundary', async () => {
    const reader = streamFromChunks([
      'event: a\ndata: ',
      'hello\n\nevent: b\nda',
      'ta: world\n\n',
    ]);
    const msgs = await collect(reader);
    expect(msgs).toEqual([
      { event: 'a', data: 'hello', id: null },
      { event: 'b', data: 'world', id: null },
    ]);
  });

  it('joins multi-line data with newlines', async () => {
    const reader = streamFromChunks(['event: x\ndata: line1\ndata: line2\n\n']);
    const msgs = await collect(reader);
    expect(msgs[0]?.data).toBe('line1\nline2');
  });

  it('skips comment lines', async () => {
    const reader = streamFromChunks([': keep-alive\nevent: x\ndata: ok\n\n']);
    const msgs = await collect(reader);
    expect(msgs).toHaveLength(1);
  });
});
