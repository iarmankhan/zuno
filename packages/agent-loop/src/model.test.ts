import { describe, expect, it } from 'vitest';
import { simulateReadableStream } from 'ai';
import type {
  LanguageModelV1,
  LanguageModelV1CallOptions,
  LanguageModelV1StreamPart,
} from '@ai-sdk/provider';
import {
  callModel,
  createAnthropicVertexModel,
  createGeminiVertexModel,
  createOpenAIModel,
  generateOnce,
} from './model.js';

const FAST_RETRY = { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 5 };

type DoGenerateReturn = Awaited<ReturnType<LanguageModelV1['doGenerate']>>;
type DoStreamReturn = Awaited<ReturnType<LanguageModelV1['doStream']>>;

interface MockImpl {
  readonly doGenerate?: (args: LanguageModelV1CallOptions) => Promise<DoGenerateReturn>;
  readonly doStream?: (args: LanguageModelV1CallOptions) => Promise<DoStreamReturn>;
}

function makeMockModel(impl: MockImpl): LanguageModelV1 {
  return {
    specificationVersion: 'v1',
    provider: 'mock',
    modelId: 'mock-model',
    defaultObjectGenerationMode: 'json',
    doGenerate:
      impl.doGenerate ??
      (() => {
        throw new Error('doGenerate not implemented in this mock');
      }),
    doStream:
      impl.doStream ??
      (() => {
        throw new Error('doStream not implemented in this mock');
      }),
  };
}

function okGenerate(text: string, promptTokens = 10, completionTokens = 5): DoGenerateReturn {
  return {
    rawCall: { rawPrompt: '', rawSettings: {} },
    finishReason: 'stop',
    usage: { promptTokens, completionTokens },
    text,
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
    const chunks: LanguageModelV1StreamPart[] = [
      { type: 'text-delta', textDelta: 'Hel' },
      { type: 'text-delta', textDelta: 'lo' },
      {
        type: 'finish',
        finishReason: 'stop',
        usage: { promptTokens: 3, completionTokens: 2 },
      },
    ];
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve({
          rawCall: { rawPrompt: '', rawSettings: {} },
          stream: simulateReadableStream({ chunks }),
        }),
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
    expect(usage.promptTokens).toBe(3);
    expect(usage.completionTokens).toBe(2);
  });

  it('forwards AbortSignal to the underlying model — abort errors the stream', async () => {
    const ac = new AbortController();
    const model = makeMockModel({
      doStream: ({ abortSignal }) =>
        Promise.resolve({
          rawCall: { rawPrompt: '', rawSettings: {} },
          stream: new ReadableStream<LanguageModelV1StreamPart>({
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
// in AI SDK v4 returns synchronously and the API request happens during stream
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

describe('provider factories', () => {
  // These tests verify each factory returns a working LanguageModelV1
  // shape — `specificationVersion: 'v1'`, callable doStream/doGenerate. We
  // cannot exercise real API calls without credentials; smoke tests against
  // real providers are gated by `RUN_REAL_PROVIDER=1` and live in the e2e
  // suite (TODO once #38–#40 e2e lands).

  it('createAnthropicVertexModel returns a v1 LanguageModel', () => {
    const model = createAnthropicVertexModel({
      modelId: 'claude-sonnet-4-5@20250929',
      project: 'test-project',
      location: 'us-east5',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
    expect(typeof model.doGenerate).toBe('function');
  });

  it('createGeminiVertexModel returns a v1 LanguageModel', () => {
    const model = createGeminiVertexModel({
      modelId: 'gemini-2.0-flash-001',
      project: 'test-project',
      location: 'us-central1',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
  });

  it('createOpenAIModel returns a v1 LanguageModel', () => {
    const model = createOpenAIModel({
      modelId: 'gpt-4o',
      apiKey: 'sk-test',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
  });

  it('createOpenAIModel accepts baseUrl + organization for Azure / proxies', () => {
    const model = createOpenAIModel({
      modelId: 'gpt-4o',
      apiKey: 'sk-test',
      baseUrl: 'https://my-azure.openai.azure.com/v1',
      organization: 'org-x',
    });
    expect(model.specificationVersion).toBe('v1');
  });
});
