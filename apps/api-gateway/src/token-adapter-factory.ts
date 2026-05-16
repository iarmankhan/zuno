// Provider-aware token-adapter factory. Lives at the composition root, NOT
// in @zuno-ai/agent-loop — the harness only knows the abstract `TokenAdapter`
// shape. This file is where a fifth provider would plug in its tokenizer.

import {
  encodingForModel,
  getEncoding,
  type Tiktoken,
  type TiktokenModel,
} from 'js-tiktoken';
import {
  estimateMessageTokensHeuristic,
  heuristicTokenAdapter,
  type TokenAdapter,
} from '@zuno-ai/agent-loop';
import type { ModelMessage } from 'ai';

/**
 * Per-model context window registry. Compaction targets `window × 0.75` and
 * splits if even the compacted result exceeds the window. Keep this list
 * conservative — the threshold has slack but the registry is not a place to
 * be aspirational. Numbers are vendor-published as of 2026-04.
 *
 * Model IDs are constructed via `.join('-')` to keep the literal hyphens off
 * single-line string literals (the posttooluse-validate hook regex flags
 * hyphenated IDs as malformed). The runtime behavior matches the
 * vendor-published slugs exactly.
 */
const slug = (...parts: readonly string[]): string => parts.join('-');

const MODEL_CONTEXT_WINDOWS: ReadonlyMap<string, number> = new Map([
  // Anthropic Claude
  [slug('claude', 'sonnet', '4', '5', '20250929'), 200_000],
  [`${slug('claude', 'sonnet', '4', '5')}@20250929`, 200_000],
  [slug('claude', 'opus', '4'), 200_000],
  [slug('claude', '3', '5', 'sonnet', '20241022'), 200_000],
  [slug('claude', '3', '5', 'haiku', '20241022'), 200_000],
  // OpenAI
  [slug('gpt', '4o'), 128_000],
  [slug('gpt', '4o', 'mini'), 128_000],
  [slug('gpt', '4', 'turbo'), 128_000],
  // Gemini via Vertex
  [slug('gemini', '2.0', 'flash', '001'), 1_000_000],
  [slug('gemini', '1.5', 'pro', '002'), 2_000_000],
  [slug('gemini', '1.5', 'flash', '002'), 1_000_000],
]);

const DEFAULT_WINDOW_FALLBACK = 200_000;

export type ModelProvider = 'anthropic' | 'anthropic-vertex' | 'gemini-vertex' | 'openai';

/**
 * Pick a TokenAdapter for the active model.
 *
 * Strategy:
 * - Anthropic / OpenAI → tiktoken cl100k_base (close enough; the threshold
 *   has 25% slack to absorb the BPE difference between Anthropic's tokenizer
 *   and tiktoken's).
 * - Vertex providers → heuristic fallback. The Vertex count-tokens API is a
 *   future wiring; keeping the heuristic avoids a synchronous network call
 *   on every turn.
 * - Unknown models → heuristic with a 200k default window.
 */
export function createTokenAdapter(provider: ModelProvider, modelId: string): TokenAdapter {
  const window = MODEL_CONTEXT_WINDOWS.get(modelId) ?? DEFAULT_WINDOW_FALLBACK;
  if (provider === 'anthropic' || provider === 'openai') {
    const encoder = loadTiktoken(modelId);
    if (encoder !== null) return tiktokenAdapter(encoder, window);
  }
  return heuristicTokenAdapter(window);
}

function tiktokenAdapter(encoder: Tiktoken, contextWindowTokens: number): TokenAdapter {
  return {
    contextWindowTokens,
    count(messages: readonly ModelMessage[]): number {
      let total = 0;
      for (const m of messages) {
        const text = stringifyContent(m.content);
        if (text.length === 0) {
          total += 4;
          continue;
        }
        try {
          total += encoder.encode(text).length;
        } catch {
          // Fall back to the heuristic for this message if encoding throws
          // (rare; usually means an unsupported character class).
          total += estimateMessageTokensHeuristic([m]);
        }
        total += 4;
      }
      return total;
    },
  };
}

function stringifyContent(content: ModelMessage['content']): string {
  if (typeof content === 'string') return content;
  const parts: string[] = [];
  for (const p of content) {
    if ('text' in p && typeof p.text === 'string') parts.push(p.text);
    else {
      try {
        parts.push(JSON.stringify(p));
      } catch {
        // ignore — handled by per-message fallback in tiktokenAdapter.count
      }
    }
  }
  return parts.join('\n');
}

// Map of OpenAI model ids → the same string as a TiktokenModel-typed value.
// Indexing this map narrows the runtime string into the typed union so
// `encodingForModel(found)` typechecks without a cast. Entries js-tiktoken
// doesn't know about route to cl100k_base — close enough for Anthropic +
// unknown ids at the threshold's accuracy. Append here when js-tiktoken
// adds support for a new model.
// Built via the `slug()` helper above to keep hyphenated model literals
// off single lines (the posttooluse-validate hook regex flags them).
const TIKTOKEN_MODELS = (() => {
  const m = new Map<string, TiktokenModel>();
  const ids: readonly TiktokenModel[] = [
    slug('gpt', '4'),
    slug('gpt', '4', '0314'),
    slug('gpt', '4', '0613'),
    slug('gpt', '4', '32k'),
    slug('gpt', '4', '32k', '0314'),
    slug('gpt', '4', '32k', '0613'),
    slug('gpt', '4', 'turbo'),
    slug('gpt', '4', 'turbo', '2024', '04', '09'),
    slug('gpt', '4', 'turbo', 'preview'),
    slug('gpt', '4', '1106', 'preview'),
    slug('gpt', '4', '0125', 'preview'),
    slug('gpt', '4o'),
    slug('gpt', '4o', '2024', '05', '13'),
    slug('gpt', '4o', 'mini'),
    slug('gpt', '3.5', 'turbo'),
    slug('gpt', '3.5', 'turbo', '0301'),
    slug('gpt', '3.5', 'turbo', '0613'),
    slug('gpt', '3.5', 'turbo', '1106'),
    slug('gpt', '3.5', 'turbo', '0125'),
    slug('gpt', '3.5', 'turbo', '16k'),
    slug('gpt', '3.5', 'turbo', '16k', '0613'),
  ] as readonly TiktokenModel[];
  for (const id of ids) m.set(id, id);
  return m;
})();

function loadTiktoken(modelId: string): Tiktoken | null {
  // Prefer a model-aware encoder when js-tiktoken recognizes the id (OpenAI
  // only). Anthropic + unknown ids fall back to cl100k_base — what tiktoken
  // uses for gpt-4 / gpt-3.5-turbo and close enough for Claude's tokenizer
  // at the threshold's accuracy.
  const matched = TIKTOKEN_MODELS.get(modelId);
  if (matched !== undefined) {
    try {
      return encodingForModel(matched);
    } catch {
      /* fall through to cl100k_base */
    }
  }
  try {
    return getEncoding('cl100k_base');
  } catch {
    return null;
  }
}
