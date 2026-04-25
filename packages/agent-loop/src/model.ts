// Streaming retry semantics — M1 limitation.
//
// `callModel` wraps `streamText` construction in `retryWithBackoff`, but AI SDK
// v4's `streamText` returns synchronously; the HTTP request is initiated lazily
// during stream consumption. Errors that surface mid-stream (rate-limit,
// overloaded, transient 5xx) therefore propagate to the caller — they are NOT
// retried here. The agent loop's recovery is "discard the partial assistant
// message, retry the turn from scratch" (Camp B + append-only messages handle
// this correctly).
//
// `generateOnce` has full retry semantics because `generateText` is Promise-
// based — retryable errors throw and `retryWithBackoff` catches them.
//
// Streaming retry with replay is tracked at issues/followups/02 for M2 if
// dogfooding shows mid-stream errors are biting users.

import { createAnthropic } from '@ai-sdk/anthropic';
import {
  generateText,
  streamText,
  type CoreMessage,
  type LanguageModelV1,
  type StreamTextResult,
  type ToolSet,
} from 'ai';
import { retryWithBackoff, type RetryOptions } from './retry.js';

export interface AnthropicModelConfig {
  readonly modelId: string;
  readonly apiKey: string;
  readonly baseUrl?: string;
}

export function createAnthropicModel(config: AnthropicModelConfig): LanguageModelV1 {
  const provider = createAnthropic({
    apiKey: config.apiKey,
    ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
  });
  return provider(config.modelId);
}

export interface CallModelOpts {
  readonly signal: AbortSignal;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

export async function callModel<TOOLS extends ToolSet>(
  model: LanguageModelV1,
  messages: readonly CoreMessage[],
  tools: TOOLS | undefined,
  opts: CallModelOpts,
  retryOpts?: Partial<RetryOptions>,
): Promise<StreamTextResult<TOOLS, never>> {
  return retryWithBackoff(
    () =>
      Promise.resolve(
        streamText({
          model,
          messages: [...messages],
          abortSignal: opts.signal,
          maxRetries: 0,
          ...(tools !== undefined ? { tools } : {}),
          ...(opts.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : {}),
          ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        }),
      ),
    retryOpts,
  );
}

export interface GenerateOnceOpts {
  readonly signal: AbortSignal;
  readonly maxTokens?: number;
  readonly temperature?: number;
}

export interface GenerateOnceResult {
  readonly text: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
}

export async function generateOnce(
  model: LanguageModelV1,
  messages: readonly CoreMessage[],
  opts: GenerateOnceOpts,
  retryOpts?: Partial<RetryOptions>,
): Promise<GenerateOnceResult> {
  const result = await retryWithBackoff(
    () =>
      generateText({
        model,
        messages: [...messages],
        abortSignal: opts.signal,
        maxRetries: 0,
        ...(opts.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : {}),
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      }),
    retryOpts,
  );
  return {
    text: result.text,
    tokensIn: result.usage.promptTokens,
    tokensOut: result.usage.completionTokens,
  };
}
