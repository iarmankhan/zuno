import { describe, expect, it } from 'vitest';
import {
  clearWorkingIndicator,
  InMemoryWorkingIndicatorStore,
  markWorkingIndicator,
  workingIndicatorKey,
} from '../src/working-indicators.js';

function makeThread() {
  const calls: string[] = [];
  return {
    thread: {
      id: 'slack:C123:1710000000.000001',
      adapter: {
        addReaction: async (threadId: string, messageId: string, emoji: string) => {
          calls.push(`add:${threadId}:${messageId}:${emoji}`);
        },
        removeReaction: async (threadId: string, messageId: string, emoji: string) => {
          calls.push(`remove:${threadId}:${messageId}:${emoji}`);
        },
      },
    },
    calls,
  };
}

describe('working indicators', () => {
  it('marks an inbound message as working and records it in the registry', async () => {
    const store = new InMemoryWorkingIndicatorStore();
    const { thread, calls } = makeThread();
    const marked = await markWorkingIndicator({
      store,
      thread,
      message: { id: '1710000000.000111' },
      sessionId: 'sess-1',
      emoji: 'eyes',
    });

    expect(marked).toBe(true);
    expect(calls).toEqual(['add:slack:C123:1710000000.000001:1710000000.000111:eyes']);
    expect(store.get(workingIndicatorKey(thread.id, 'sess-1'))).toEqual({
      threadId: thread.id,
      sessionId: 'sess-1',
      messageId: '1710000000.000111',
      emoji: 'eyes',
    });
  });

  it('moves the indicator to the latest inbound message for the same run', async () => {
    const store = new InMemoryWorkingIndicatorStore();
    const { thread, calls } = makeThread();
    await markWorkingIndicator({
      store,
      thread,
      message: { id: '1710000000.000111' },
      sessionId: 'sess-1',
      emoji: 'eyes',
    });
    await markWorkingIndicator({
      store,
      thread,
      message: { id: '1710000000.000222' },
      sessionId: 'sess-1',
      emoji: 'eyes',
    });

    expect(calls).toEqual([
      'add:slack:C123:1710000000.000001:1710000000.000111:eyes',
      'remove:slack:C123:1710000000.000001:1710000000.000111:eyes',
      'add:slack:C123:1710000000.000001:1710000000.000222:eyes',
    ]);
    expect(store.get(workingIndicatorKey(thread.id, 'sess-1'))?.messageId).toBe('1710000000.000222');
  });

  it('clears the indicator on terminal events', async () => {
    const store = new InMemoryWorkingIndicatorStore();
    const { thread, calls } = makeThread();
    await markWorkingIndicator({
      store,
      thread,
      message: { id: '1710000000.000111' },
      sessionId: 'sess-1',
      emoji: 'eyes',
    });

    const cleared = await clearWorkingIndicator({
      store,
      thread,
      sessionId: 'sess-1',
    });

    expect(cleared).toBe(true);
    expect(calls).toEqual([
      'add:slack:C123:1710000000.000001:1710000000.000111:eyes',
      'remove:slack:C123:1710000000.000001:1710000000.000111:eyes',
    ]);
    expect(store.size()).toBe(0);
  });

  it('fails soft when reactions are unsupported or the adapter call throws', async () => {
    const warnings: string[] = [];
    const store = new InMemoryWorkingIndicatorStore();
    const thread = {
      id: 'slack:C123:1710000000.000001',
      adapter: {
        addReaction: async () => {
          throw new Error('unsupported');
        },
        removeReaction: async () => {
          throw new Error('gone');
        },
      },
    };

    const marked = await markWorkingIndicator({
      store,
      thread,
      message: { id: '1710000000.000111' },
      sessionId: 'sess-1',
      emoji: 'eyes',
      logger: { warn: (message) => warnings.push(message) },
    });
    const cleared = await clearWorkingIndicator({
      store,
      thread,
      sessionId: 'sess-1',
      logger: { warn: (message) => warnings.push(message) },
    });

    expect(marked).toBe(false);
    expect(cleared).toBe(false);
    expect(store.size()).toBe(0);
    expect(warnings[0]).toContain('addReaction failed');
  });
});
