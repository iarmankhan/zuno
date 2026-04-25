import type {
  LanguageModelV1,
  LanguageModelV1CallOptions,
  LanguageModelV1StreamPart,
} from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';

export interface ScriptedTurn {
  readonly text?: string;
  readonly toolCall?: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly args: Record<string, unknown>;
  };
}

/**
 * A LanguageModelV1 implementation that replays a scripted sequence of
 * turns. Each `runTurn` call consumes one entry. When the script is
 * exhausted, the model returns a finishReason='stop' with no body — the
 * loop interprets that as "model done, no tool call" and finalizes.
 */
export interface ScriptedModelHandle {
  readonly model: LanguageModelV1;
  readonly callCount: () => number;
}

export function createScriptedModel(turns: readonly ScriptedTurn[]): ScriptedModelHandle {
  let i = 0;
  const model: LanguageModelV1 = {
    specificationVersion: 'v1',
    provider: 'mock',
    modelId: 'mock-scripted',
    defaultObjectGenerationMode: 'json',
    doGenerate: () => Promise.reject(new Error('doGenerate not used by streamText')),
    doStream: (_a: LanguageModelV1CallOptions): Promise<Awaited<ReturnType<LanguageModelV1['doStream']>>> => {
      const turn: ScriptedTurn = turns[i] ?? {};
      i += 1;
      const chunks: LanguageModelV1StreamPart[] = [];
      if (typeof turn.text === 'string' && turn.text.length > 0) {
        chunks.push({ type: 'text-delta', textDelta: turn.text });
      }
      if (turn.toolCall !== undefined) {
        chunks.push({
          type: 'tool-call',
          toolCallType: 'function',
          toolCallId: turn.toolCall.toolCallId,
          toolName: turn.toolCall.toolName,
          args: JSON.stringify(turn.toolCall.args),
        });
        chunks.push({
          type: 'finish',
          finishReason: 'tool-calls',
          usage: { promptTokens: 100, completionTokens: 30 },
        });
      } else {
        chunks.push({
          type: 'finish',
          finishReason: 'stop',
          usage: { promptTokens: 100, completionTokens: 30 },
        });
      }
      return Promise.resolve({
        rawCall: { rawPrompt: '', rawSettings: {} },
        stream: simulateReadableStream({ chunks }),
      });
    },
  };
  return { model, callCount: () => i };
}
