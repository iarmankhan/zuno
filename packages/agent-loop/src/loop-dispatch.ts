import {
  messageId as brandMessageId,
  newId,
  type AgentEvent,
  type MessageId,
  type SessionId,
  type Tool,
  type ToolContext,
} from '@zuno/shared';
import type { Storage, UIMessagePart } from '@zuno/storage/interface';
import { dispatchTool } from './built-in-tools.js';
import { partsAfterToolResult, type PendingToolCall } from './message-parts.js';

export interface DispatchedToolCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly args: unknown;
  readonly status: 'ok' | 'error';
  readonly result: unknown;
}

/**
 * Dispatch all tool calls from the assistant message in order, updating the
 * persisted message after each one (so a crash mid-dispatch leaves a partial
 * record we can resume from).
 */
export async function dispatchAndPersistToolCalls(args: {
  readonly storage: Storage;
  readonly sessionId: SessionId;
  readonly messageId: MessageId;
  readonly tools: readonly Tool[];
  readonly toolCtx: ToolContext;
  readonly initialParts: readonly UIMessagePart[];
  readonly toolCalls: readonly PendingToolCall[];
}): Promise<readonly DispatchedToolCall[]> {
  const out: DispatchedToolCall[] = [];
  let parts = args.initialParts;
  for (const tc of args.toolCalls) {
    const tcEvent: AgentEvent = {
      kind: 'agent.tool.called',
      payload: {
        toolCallId: tc.toolCallId,
        tool: tc.toolName,
        argsSummary: summarizeArgs(tc.args),
      },
    };
    await args.storage.appendEvent({ sessionId: args.sessionId, event: tcEvent });

    const perCallCtx: ToolContext = { ...args.toolCtx, toolCallId: tc.toolCallId };
    const dispatched = await dispatchTool(args.tools, tc.toolName, tc.args, perCallCtx);
    let result: unknown;
    let status: 'ok' | 'error';
    if (dispatched.result.isOk()) {
      result = dispatched.result.value;
      status = 'ok';
    } else {
      result = { error: dispatched.result.error };
      status = 'error';
    }
    parts = partsAfterToolResult(parts, tc.toolCallId, result);
    await args.storage.updateMessageParts(args.messageId, parts);

    const completed: AgentEvent = {
      kind: 'agent.tool.completed',
      payload: { toolCallId: tc.toolCallId, status, summary: summarizeResult(result) },
    };
    await args.storage.appendEvent({ sessionId: args.sessionId, event: completed });

    out.push({ toolCallId: tc.toolCallId, toolName: tc.toolName, args: tc.args, status, result });
  }
  return out;
}

function summarizeArgs(args: unknown): string {
  try {
    const s = JSON.stringify(args);
    return s.length > 240 ? s.slice(0, 237) + '...' : s;
  } catch {
    return '<unserializable>';
  }
}

function summarizeResult(result: unknown): string {
  if (typeof result === 'string') {
    return result.length > 240 ? result.slice(0, 237) + '...' : result;
  }
  try {
    const s = JSON.stringify(result);
    return s.length > 240 ? s.slice(0, 237) + '...' : s;
  } catch {
    return '<unserializable>';
  }
}

export function newMessageEventId(): MessageId {
  return brandMessageId(newId());
}
