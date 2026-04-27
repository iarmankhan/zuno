// Provider-agnostic model invocation helpers. Concrete provider factories
// (Anthropic, Vertex, OpenAI, …) live at the composition root in
// `apps/api-gateway/src/model-factories.ts`. The harness only knows about
// the AI SDK's `LanguageModelV1` shape — adding a new provider must never
// require a change in this package.
//
// Synchronous construction errors are caught and retried via retryWithBackoff.
// Mid-stream errors (rate-limit, disconnect, content-filter triggered
// post-tokens) propagate to the consumer; the agent loop owns recovery for
// stream-level failures by discarding the partial assistant message and
// retrying the turn.
//
// `generateOnce` has full retry semantics because `generateText` is Promise-
// based — retryable errors throw and `retryWithBackoff` catches them.
//
// Streaming retry with replay is tracked in FOLLOW_UPS.md for M2.

import {
  generateText,
  streamText,
  type CoreMessage,
  type LanguageModelV1,
  type StreamTextResult,
  type ToolSet,
} from 'ai';
import { retryWithBackoff, type RetryOptions } from './retry.js';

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
