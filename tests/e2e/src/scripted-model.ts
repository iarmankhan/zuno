import type {
  LanguageModelV3,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from '@ai-sdk/provider';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';

export interface ScriptedTurn {
  readonly text?: string;
  readonly toolCall?: {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly args: Record<string, unknown>;
  };
}

/**
 * A LanguageModelV3 implementation that replays a scripted sequence of
 * turns. Each `runTurn` call consumes one entry. When the script is
 * exhausted, the model returns a finishReason='stop' with no body — the
 * loop interprets that as "model done, no tool call" and finalizes.
 */
export interface ScriptedModelHandle {
  readonly model: LanguageModelV3;
  readonly callCount: () => number;
}

function v3Usage(promptTokens: number, completionTokens: number): LanguageModelV3Usage {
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

export function createScriptedModel(turns: readonly ScriptedTurn[]): ScriptedModelHandle {
  let i = 0;
  const model = new MockLanguageModelV3({
    provider: 'mock',
    modelId: 'mock-scripted',
    doGenerate: () => Promise.reject(new Error('doGenerate not used by streamText')),
    doStream: () => {
      const turn: ScriptedTurn = turns[i] ?? {};
      i += 1;
      const chunks: LanguageModelV3StreamPart[] = [{ type: 'stream-start', warnings: [] }];
      if (typeof turn.text === 'string' && turn.text.length > 0) {
        chunks.push({ type: 'text-start', id: 't0' });
        chunks.push({ type: 'text-delta', id: 't0', delta: turn.text });
        chunks.push({ type: 'text-end', id: 't0' });
      }
      if (turn.toolCall !== undefined) {
        chunks.push({
          type: 'tool-call',
          toolCallId: turn.toolCall.toolCallId,
          toolName: turn.toolCall.toolName,
          input: JSON.stringify(turn.toolCall.args),
        });
        chunks.push({
          type: 'finish',
          finishReason: { unified: 'tool-calls', raw: 'tool-calls' },
          usage: v3Usage(100, 30),
        });
      } else {
        chunks.push({
          type: 'finish',
          finishReason: { unified: 'stop', raw: 'stop' },
          usage: v3Usage(100, 30),
        });
      }
      return Promise.resolve({
        stream: simulateReadableStream({ chunks }),
      });
    },
  });
  return { model, callCount: () => i };
}
