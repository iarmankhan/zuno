import type { ModelMessage } from 'ai';

/**
 * Provider-agnostic token-counting + context-window contract used by
 * compaction. The harness itself never imports a provider tokenizer — a
 * concrete adapter is supplied by the composition root (e.g.
 * `apps/api-gateway/src/model-factories.ts` picks tiktoken for
 * Anthropic/OpenAI and the heuristic for Vertex). When no adapter is
 * supplied, the heuristic adapter is used.
 */
export interface TokenAdapter {
  /**
   * Best-effort token count for the message list as it would appear after
   * shaping by `streamText` / `generateText`. Implementations should err
   * slightly high so the compaction threshold fires before the real
   * provider rejects the request.
   */
  count(messages: readonly ModelMessage[]): number;
  /**
   * Hard ceiling for the active model. Compaction targets
   * `contextWindowTokens × threshold` (default 75%) — split fires when the
   * compacted result still exceeds that ceiling.
   */
  readonly contextWindowTokens: number;
}

/**
 * Heuristic 4-chars-per-token estimator + safe-default 200k window.
 * Drop-in for environments without a real tokenizer (Vertex, dev/test, or
 * unknown model ids). Wrong by 10–20% on token-dense content (code, JSON);
 * the threshold has slack to absorb that.
 */
export function heuristicTokenAdapter(contextWindowTokens = 200_000): TokenAdapter {
  return {
    contextWindowTokens,
    count: estimateMessageTokensHeuristic,
  };
}

export function estimateMessageTokensHeuristic(messages: readonly ModelMessage[]): number {
  let total = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') {
      total += approxTokens(m.content);
    } else {
      for (const part of m.content) {
        if ('text' in part && typeof part.text === 'string') {
          total += approxTokens(part.text);
        } else {
          try {
            total += approxTokens(JSON.stringify(part));
          } catch {
            total += 50;
          }
        }
      }
    }
    total += 4;
  }
  return total;
}

function approxTokens(s: string): number {
  return Math.ceil(s.length / 4);
}
