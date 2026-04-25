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
