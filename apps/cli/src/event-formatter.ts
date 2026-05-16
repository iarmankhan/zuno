import type { InferUIMessageChunk, UIMessage } from 'ai';
import type { ZunoDataParts, ZunoFinishMetadata, ZunoStartMetadata } from '@zuno-ai/shared';

type ZunoMetadata = ZunoStartMetadata | ZunoFinishMetadata | undefined;
type ZunoUIMessage = UIMessage<ZunoMetadata, ZunoDataParts>;
export type ZunoUIMessageChunk = InferUIMessageChunk<ZunoUIMessage>;

/**
 * Render an AI SDK v6 UIMessage stream chunk as a human-readable line
 * for the CLI tail. Returns null when the chunk is internal framing
 * (text-start/end, finish-step, etc.) and shouldn't produce output.
 *
 * Stateful — text-delta chunks are buffered between text-start and
 * text-end so the CLI emits one [msg] line per assistant text part
 * (matching the pre-v6 visual output instead of streaming character
 * by character).
 */
export interface FormattedEvent {
  readonly line: string;
  readonly terminal: 'completed' | 'failed' | null;
}

export interface FormatterState {
  readonly textBuffers: Map<string, string>;
  readonly toolNames: Map<string, string>;
}

export function newFormatterState(): FormatterState {
  return { textBuffers: new Map(), toolNames: new Map() };
}

export function formatChunk(
  state: FormatterState,
  chunk: ZunoUIMessageChunk,
): FormattedEvent | null {
  switch (chunk.type) {
    case 'start':
      return { line: dim('▸ run created'), terminal: null };

    case 'start-step':
      return { line: dim('▸ turn started'), terminal: null };

    case 'text-start':
      state.textBuffers.set(chunk.id, '');
      return null;

    case 'text-delta':
      state.textBuffers.set(
        chunk.id,
        (state.textBuffers.get(chunk.id) ?? '') + chunk.delta,
      );
      return null;

    case 'text-end': {
      const text = state.textBuffers.get(chunk.id) ?? '';
      state.textBuffers.delete(chunk.id);
      if (text.trim().length === 0) return null;
      return { line: `${prefix('msg')} ${text}`, terminal: null };
    }

    case 'tool-input-available': {
      state.toolNames.set(chunk.toolCallId, chunk.toolName);
      const args = formatJsonish(chunk.input);
      return { line: `${prefix('tool')} ${chunk.toolName} ${dim(args)}`, terminal: null };
    }

    case 'tool-output-available': {
      state.toolNames.delete(chunk.toolCallId);
      return {
        line: `${prefix('ok')} ${formatJsonish(chunk.output)}`,
        terminal: null,
      };
    }

    case 'tool-output-error':
      state.toolNames.delete(chunk.toolCallId);
      return { line: `${prefix('err')} ${chunk.errorText}`, terminal: null };

    case 'data-zuno-cost-update':
      return {
        line: dim(
          `▸ ${String(chunk.data.tokensIn)} in / ${String(chunk.data.tokensOut)} out tokens`,
        ),
        terminal: null,
      };

    case 'data-zuno-warning':
      return { line: `${prefix('warn')} ${chunk.data.reason}`, terminal: null };

    case 'finish':
      return { line: `${prefix('done')} session completed`, terminal: 'completed' };

    case 'error':
      return { line: `${prefix('fail')} ${chunk.errorText}`, terminal: 'failed' };

    default:
      // text-end framing edge cases, finish-step, abort, message-metadata,
      // reasoning-*, source-*, file, tool-input-start/delta, and other
      // data-zuno-* parts: silent at the CLI surface.
      return null;
  }
}

function prefix(label: string): string {
  return `[${label}]`;
}

function dim(s: string): string {
  return s;
}

function formatJsonish(v: unknown): string {
  if (typeof v === 'string') return v.length > 240 ? v.slice(0, 237) + '...' : v;
  try {
    const s = JSON.stringify(v);
    return s.length > 240 ? s.slice(0, 237) + '...' : s;
  } catch {
    return '<unserializable>';
  }
}
