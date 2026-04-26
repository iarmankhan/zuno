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

import { readFileSync } from 'node:fs';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createVertex } from '@ai-sdk/google-vertex';
import { createVertexAnthropic } from '@ai-sdk/google-vertex/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import {
  generateText,
  streamText,
  type CoreMessage,
  type LanguageModelV1,
  type StreamTextResult,
  type ToolSet,
} from 'ai';
import { retryWithBackoff, type RetryOptions } from './retry.js';

interface ServiceAccountKey {
  type?: string;
  project_id?: string;
  private_key_id?: string;
  private_key?: string;
  client_email?: string;
  client_id?: string;
}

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

export interface AnthropicVertexModelConfig {
  readonly modelId: string;
  readonly project: string;
  readonly location: string;
  readonly serviceAccountKey?: string;
}

/**
 * Anthropic Claude served via Google Vertex AI. For customers with GCP
 * commits, GCP-only data residency, or GCP-routed BAA preference. Falls back
 * to Application Default Credentials when `serviceAccountKey` is not provided.
 */
export function createAnthropicVertexModel(config: AnthropicVertexModelConfig): LanguageModelV1 {
  const provider = createVertexAnthropic({
    project: config.project,
    location: config.location,
    ...(config.serviceAccountKey !== undefined
      ? { googleAuthOptions: { credentials: parseServiceAccountKey(config.serviceAccountKey) } }
      : {}),
  });
  return provider(config.modelId);
}

export interface GeminiVertexModelConfig {
  readonly modelId: string;
  readonly project: string;
  readonly location: string;
  readonly serviceAccountKey?: string;
}

/**
 * Gemini served via Google Vertex AI. Alternative for testing and for
 * cost-sensitive customers — meaningful price/perf delta vs Claude.
 */
export function createGeminiVertexModel(config: GeminiVertexModelConfig): LanguageModelV1 {
  const provider = createVertex({
    project: config.project,
    location: config.location,
    ...(config.serviceAccountKey !== undefined
      ? { googleAuthOptions: { credentials: parseServiceAccountKey(config.serviceAccountKey) } }
      : {}),
  });
  return provider(config.modelId);
}

export interface OpenAIModelConfig {
  readonly modelId: string;
  readonly apiKey: string;
  readonly baseUrl?: string;
  readonly organization?: string;
}

/**
 * OpenAI direct (or Azure OpenAI / proxy via `baseUrl`). For customers
 * standardized on OpenAI; also useful as a sanity-check second-opinion in dev.
 */
export function createOpenAIModel(config: OpenAIModelConfig): LanguageModelV1 {
  const provider = createOpenAI({
    apiKey: config.apiKey,
    ...(config.baseUrl !== undefined ? { baseURL: config.baseUrl } : {}),
    ...(config.organization !== undefined ? { organization: config.organization } : {}),
  });
  return provider(config.modelId);
}

/**
 * Parse a service-account key argument that may be either a JSON literal
 * (the key contents) or a path to a JSON file. The Vertex SDK's
 * `googleAuthOptions.credentials` field expects the parsed object.
 */
function parseServiceAccountKey(value: string): ServiceAccountKey {
  const trimmed = value.trim();
  const text = trimmed.startsWith('{') ? trimmed : readFileSync(trimmed, 'utf8');
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('service account key must be a JSON object');
  }
  const out: ServiceAccountKey = {};
  if ('type' in raw && typeof raw.type === 'string') out.type = raw.type;
  if ('project_id' in raw && typeof raw.project_id === 'string') out.project_id = raw.project_id;
  if ('private_key_id' in raw && typeof raw.private_key_id === 'string') {
    out.private_key_id = raw.private_key_id;
  }
  if ('private_key' in raw && typeof raw.private_key === 'string') out.private_key = raw.private_key;
  if ('client_email' in raw && typeof raw.client_email === 'string') {
    out.client_email = raw.client_email;
  }
  if ('client_id' in raw && typeof raw.client_id === 'string') out.client_id = raw.client_id;
  return out;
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
