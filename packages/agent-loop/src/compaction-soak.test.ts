import { describe, expect, it } from 'vitest';
import type { LanguageModel, ModelMessage } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { compactIfNeeded } from './compaction.js';
import { heuristicTokenAdapter, type TokenAdapter } from './token-adapter.js';

// Soak-style test: simulate the "long-running session" path through
// compactIfNeeded with a small synthetic context window. Asserts the two
// behaviors that matter for #37:
//   - compaction fires repeatedly as the message list grows
//   - eventually `split_required` fires when even (summary + recent) is
//     still over the threshold
// Stub model returns a fixed summary so the test runs in milliseconds.

function stubSummaryModel(summary: string): LanguageModel {
  return new MockLanguageModelV3({
    provider: 'stub',
    modelId: 'stub-summary',
    doGenerate: () =>
      Promise.resolve({
        content: [{ type: 'text', text: summary }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: {
          inputTokens: { total: 100, noCache: 100, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 50, text: 50, reasoning: undefined },
        },
        warnings: [],
      }),
    doStream: () => {
      throw new Error('soak test should not stream');
    },
  });
}

function makeUserMessage(turn: number, sizeChars: number): ModelMessage {
  return {
    role: 'user',
    content: `T${String(turn)}: ${'x'.repeat(sizeChars)}`,
  };
}

function makeAssistantMessage(turn: number, sizeChars: number): ModelMessage {
  return {
    role: 'assistant',
    content: `R${String(turn)}: ${'y'.repeat(sizeChars)}`,
  };
}

describe('compaction soak (200-turn synthetic session)', () => {
  it('fires multiple compactions and at least one split before turn 200', async () => {
    // Tight window so compaction triggers without needing 200k tokens of
    // synthetic content. With 4 chars/token, an 8k-window means compaction
    // triggers around ~24 KB of message content (75% threshold).
    const adapter: TokenAdapter = heuristicTokenAdapter(8_000);
    const model = stubSummaryModel(
      'Earlier summary. Files: /a.ts /b.ts. Tests passed. Continuing.',
    );

    const messages: ModelMessage[] = [];
    let compactCount = 0;
    let splitCount = 0;
    let lastSummary = '';

    for (let turn = 0; turn < 200; turn++) {
      // Mid-soak the per-turn payload grows (simulating long bash output /
      // large file reads) — that's what forces the split path: even after
      // older messages compact down to a short summary, the 10 most-recent
      // are by themselves over the 8k-token window's 75% threshold.
      // Mid-soak: each message grows ~12× so the 10 most-recent alone exceed
      // the 8k window's 75% threshold (forcing split rather than just
      // compaction).
      const sizeMul = turn >= 100 ? 12 : 1;
      messages.push(makeUserMessage(turn, 200 * sizeMul));
      messages.push(makeAssistantMessage(turn, 400 * sizeMul));

      const outcome = await compactIfNeeded(
        model,
        messages,
        { tokenAdapter: adapter, recentMessagesKept: 10 },
        new AbortController().signal,
      );

      if (outcome.kind === 'compacted') {
        compactCount += 1;
        lastSummary = outcome.summary;
        // Replace the message list with the compacted one — that's what the
        // real loop does on the next turn.
        messages.length = 0;
        messages.push(...outcome.messages);
      } else if (outcome.kind === 'split_required') {
        splitCount += 1;
        lastSummary = outcome.summary;
        // Real loop would create a child session here; for the soak test we
        // emulate that by resetting to the recent tail + summary message.
        messages.length = 0;
        messages.push(
          { role: 'system', content: `Earlier in this session: ${outcome.summary}` },
          ...outcome.recentMessages,
        );
      }
    }

    expect(compactCount).toBeGreaterThanOrEqual(2);
    expect(splitCount).toBeGreaterThanOrEqual(1);
    expect(lastSummary).toContain('Earlier summary');
  });

  it('stays in `no_change` when messages fit under the threshold', async () => {
    const adapter: TokenAdapter = heuristicTokenAdapter(200_000);
    const model = stubSummaryModel('unused');
    const messages: ModelMessage[] = [];
    for (let i = 0; i < 50; i++) {
      messages.push(makeUserMessage(i, 100));
      messages.push(makeAssistantMessage(i, 100));
    }
    const outcome = await compactIfNeeded(
      model,
      messages,
      { tokenAdapter: adapter },
      new AbortController().signal,
    );
    expect(outcome.kind).toBe('no_change');
  });

  it('passes through the heuristic adapter when none is supplied', async () => {
    // Sanity: leaving `tokenAdapter` unset should not throw and should
    // behave like the heuristic with the default 200k window.
    const model = stubSummaryModel('unused');
    const messages: ModelMessage[] = [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ];
    const outcome = await compactIfNeeded(model, messages, {}, new AbortController().signal);
    expect(outcome.kind).toBe('no_change');
  });
});
