import { describe, expect, it } from 'vitest';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import type {
  LanguageModelV3,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from '@ai-sdk/provider';
import { callModel, generateOnce } from './model.js';

const FAST_RETRY = { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 };

type DoGenerateReturn = Awaited<ReturnType<LanguageModelV3['doGenerate']>>;
type DoStreamReturn = Awaited<ReturnType<LanguageModelV3['doStream']>>;

interface MockImpl {
  readonly doGenerate?: LanguageModelV3['doGenerate'];
  readonly doStream?: LanguageModelV3['doStream'];
}

function makeMockModel(impl: MockImpl): LanguageModelV3 {
  return new MockLanguageModelV3({
    ...(impl.doGenerate !== undefined ? { doGenerate: impl.doGenerate } : {}),
    ...(impl.doStream !== undefined ? { doStream: impl.doStream } : {}),
  });
}

function v3Usage(promptTokens = 10, completionTokens = 5): LanguageModelV3Usage {
  return {
    inputTokens: {
      total: promptTokens,
      noCache: promptTokens,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: completionTokens,
      text: completionTokens,
      reasoning: undefined,
    },
  };
}

function okGenerate(text: string, promptTokens = 10, completionTokens = 5): DoGenerateReturn {
  return {
    content: [{ type: 'text', text }],
    finishReason: { unified: 'stop', raw: 'stop' },
    usage: v3Usage(promptTokens, completionTokens),
    warnings: [],
  };
}

describe('generateOnce', () => {
  it('returns text and token usage on success', async () => {
    const model = makeMockModel({
      doGenerate: () => Promise.resolve(okGenerate('Hello world', 12, 7)),
    });
    const result = await generateOnce(
      model,
      [{ role: 'user', content: 'hi' }],
      { signal: new AbortController().signal },
      FAST_RETRY,
    );
    expect(result.text).toBe('Hello world');
    expect(result.tokensIn).toBe(12);
    expect(result.tokensOut).toBe(7);
  });

  it('retries on rate-limit error then succeeds', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        if (attempts === 1) throw new Error('rate limit exceeded');
        return Promise.resolve(okGenerate('OK after retry'));
      },
    });
    const result = await generateOnce(
      model,
      [{ role: 'user', content: 'hi' }],
      { signal: new AbortController().signal },
      FAST_RETRY,
    );
    expect(result.text).toBe('OK after retry');
    expect(attempts).toBe(2);
  });

  it('retries up to maxAttempts on persistent rate-limit then throws', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        throw new Error('rate limit exceeded');
      },
    });
    await expect(
      generateOnce(
        model,
        [{ role: 'user', content: 'hi' }],
        { signal: new AbortController().signal },
        FAST_RETRY,
      ),
    ).rejects.toThrow(/rate limit/i);
    expect(attempts).toBe(FAST_RETRY.maxAttempts);
  });

  it('does not retry on auth failure', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        throw new Error('unauthorized: invalid api key');
      },
    });
    await expect(
      generateOnce(
        model,
        [{ role: 'user', content: 'hi' }],
        { signal: new AbortController().signal },
        FAST_RETRY,
      ),
    ).rejects.toThrow(/unauthorized/i);
    expect(attempts).toBe(1);
  });

  it('does not retry on context-overflow error', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        throw new Error('context length exceeded');
      },
    });
    await expect(
      generateOnce(
        model,
        [{ role: 'user', content: 'hi' }],
        { signal: new AbortController().signal },
        FAST_RETRY,
      ),
    ).rejects.toThrow(/context length/i);
    expect(attempts).toBe(1);
  });
});

describe('callModel', () => {
  it('streams text chunks from the model', async () => {
    const chunks: LanguageModelV3StreamPart[] = [
      { type: 'stream-start', warnings: [] },
      { type: 'text-start', id: 't1' },
      { type: 'text-delta', id: 't1', delta: 'Hel' },
      { type: 'text-delta', id: 't1', delta: 'lo' },
      { type: 'text-end', id: 't1' },
      {
        type: 'finish',
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: v3Usage(3, 2),
      },
    ];
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve({
          stream: simulateReadableStream({ chunks }),
        }) satisfies Promise<DoStreamReturn>,
    });

    const result = await callModel(
      model,
      [{ role: 'user', content: 'hi' }],
      undefined,
      { signal: new AbortController().signal },
      FAST_RETRY,
    );

    const collected: string[] = [];
    for await (const part of result.textStream) collected.push(part);
    expect(collected.join('')).toBe('Hello');
    const usage = await result.usage;
    expect(usage.inputTokens).toBe(3);
    expect(usage.outputTokens).toBe(2);
  });

  it('forwards AbortSignal to the underlying model — abort errors the stream', async () => {
    const ac = new AbortController();
    const model = makeMockModel({
      doStream: ({ abortSignal }) =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV3StreamPart>({
            start(controller) {
              abortSignal?.addEventListener('abort', () => {
                controller.error(new Error('aborted'));
              });
            },
          }),
        }),
    });

    const result = await callModel(
      model,
      [{ role: 'user', content: 'hi' }],
      undefined,
      { signal: ac.signal },
      FAST_RETRY,
    );

    setTimeout(() => {
      ac.abort();
    }, 5);

    let threw = false;
    try {
      for await (const _part of result.textStream) {
        // consume; should error before any chunks
      }
    } catch {
      threw = true;
    }
    expect(threw).toBe(true);
  });
});

// callModel deliberately does not retry on mid-stream HTTP errors. streamText
// in AI SDK v6 returns synchronously and the API request happens during stream
// consumption; retryWithBackoff only catches errors that throw synchronously
// at construction time. The agent loop is responsible for higher-level
// recovery (re-prompting after a stream-level failure). generateOnce is the
// path with full retry semantics — see its tests above.

describe('classifier integration', () => {
  it('treats 429-like messages as retryable', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        if (attempts < 2) throw new Error('429 Too Many Requests');
        return Promise.resolve(okGenerate('done'));
      },
    });
    const result = await generateOnce(
      model,
      [{ role: 'user', content: 'hi' }],
      { signal: new AbortController().signal },
      FAST_RETRY,
    );
    expect(result.text).toBe('done');
    expect(attempts).toBe(2);
  });

  it('treats overloaded as retryable', async () => {
    let attempts = 0;
    const model = makeMockModel({
      doGenerate: () => {
        attempts += 1;
        if (attempts < 2) throw new Error('Service overloaded — try again');
        return Promise.resolve(okGenerate('done'));
      },
    });
    const result = await generateOnce(
      model,
      [{ role: 'user', content: 'hi' }],
      { signal: new AbortController().signal },
      FAST_RETRY,
    );
    expect(result.text).toBe('done');
    expect(attempts).toBe(2);
  });
});

// Provider-factory shape tests (createAnthropicModel,
// createAnthropicVertexModel, etc.) live in
// `apps/api-gateway/src/model-factories.test.ts` — the factories
// themselves moved out of @zuno-ai/agent-loop in the thin-harness audit.
