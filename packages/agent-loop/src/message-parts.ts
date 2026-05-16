import type { UIMessagePart } from '@zuno-ai/storage/interface';

export interface PendingToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly args: unknown;
}

/**
 * Build the parts of an assistant message from accumulated streamText output.
 * Tool calls land as `dynamic-tool` parts in `input-available` state; the
 * loop flips them to `output-available` (or `output-error`) after dispatching
 * via updateMessageParts.
 *
 * v6 note: we use `dynamic-tool` rather than the typed `tool-${name}` part
 * type because our agent's tool registry is built at runtime from the
 * Tool[] array — the toolName isn't a TS template-literal key. Both
 * variants render identically in AI Elements.
 */
export function buildAssistantParts(
  text: string,
  toolCalls: readonly PendingToolCall[],
): readonly UIMessagePart[] {
  const parts: UIMessagePart[] = [];
  if (text.length > 0) parts.push({ type: 'text', text });
  for (const tc of toolCalls) {
    parts.push({
      type: 'dynamic-tool',
      toolName: tc.toolName,
      toolCallId: tc.toolCallId,
      state: 'input-available',
      input: tc.args,
    });
  }
  return parts;
}

export function partsAfterToolResult(
  prevParts: readonly UIMessagePart[],
  toolCallId: string,
  result: unknown,
): readonly UIMessagePart[] {
  return prevParts.map((p) => {
    if (p.type !== 'dynamic-tool') return p;
    if (p.toolCallId !== toolCallId) return p;
    return {
      type: 'dynamic-tool',
      toolName: p.toolName,
      toolCallId: p.toolCallId,
      state: 'output-available',
      input: p.input,
      output: result,
    };
  });
}
