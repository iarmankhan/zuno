import type { UIMessagePart } from '@zuno/storage/interface';

export interface PendingToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly args: unknown;
}

/**
 * Build the parts of an assistant message from accumulated streamText output.
 * Tool calls land in 'call' state; the loop flips them to 'result' after
 * dispatching via updateMessageParts.
 */
export function buildAssistantParts(
  text: string,
  toolCalls: readonly PendingToolCall[],
): readonly UIMessagePart[] {
  const parts: UIMessagePart[] = [];
  if (text.length > 0) parts.push({ type: 'text', text });
  for (const tc of toolCalls) {
    parts.push({
      type: 'tool-invocation',
      toolInvocation: {
        state: 'call',
        toolCallId: tc.toolCallId,
        toolName: tc.toolName,
        args: tc.args,
      },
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
    if (p.type !== 'tool-invocation') return p;
    const inv = p.toolInvocation;
    if (inv.toolCallId !== toolCallId) return p;
    return {
      type: 'tool-invocation',
      toolInvocation: {
        state: 'result',
        toolCallId: inv.toolCallId,
        toolName: inv.toolName,
        args: inv.args,
        result,
      },
    };
  });
}
