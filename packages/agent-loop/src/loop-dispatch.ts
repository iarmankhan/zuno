import { err } from 'neverthrow';
import {
  messageId as brandMessageId,
  newId,
  type AgentEvent,
  type MessageId,
  type SessionId,
  type Tool,
  type ToolContext,
  type WorkingCopyId,
} from '@zuno-ai/shared';
import type { Storage, UIMessagePart } from '@zuno-ai/storage/interface';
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
 * Tools that need a sandbox working copy. When the agent calls one of
 * these and the session has no WC attached, the lazy-provision callback
 * fires before dispatch. `delegate_task` inherits its parent's WC and
 * the memory tool / load_skill don't touch the sandbox.
 */
const SANDBOX_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'write',
  'edit',
  'grep',
  'bash',
  'fetch',
  'glob',
]);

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
  /**
   * Lazy-provision callback. Called the first time a sandbox-touching
   * tool is about to dispatch on a session with no WC attached. Returns
   * the new WC id (or an error message). Pure-LLM turns never invoke
   * this — `SANDBOX_TOOLS` gates the call site.
   */
  readonly ensureWorkspace?: () => Promise<
    { readonly ok: true; readonly workingCopyId: WorkingCopyId } | { readonly ok: false; readonly reason: string }
  >;
}): Promise<readonly DispatchedToolCall[]> {
  const out: DispatchedToolCall[] = [];
  let parts = args.initialParts;
  let liveCtx = args.toolCtx;
  for (const tc of args.toolCalls) {
    const tcEvent: AgentEvent = {
      kind: 'agent.tool.called',
      payload: {
        toolCallId: tc.toolCallId,
        tool: tc.toolName,
        argsSummary: summarizeArgs(tc.args),
        input: tc.args,
      },
    };
    await args.storage.appendEvent({ sessionId: args.sessionId, event: tcEvent });

    if (
      SANDBOX_TOOLS.has(tc.toolName) &&
      liveCtx.workingCopyId === null &&
      args.ensureWorkspace !== undefined
    ) {
      const ensured = await args.ensureWorkspace();
      if (!ensured.ok) {
        const failResult = err({
          kind: 'tool_failed',
          toolName: tc.toolName,
          reason: `lazy-provision failed: ${ensured.reason}`,
          retryable: false,
        });
        const result: unknown = { error: failResult.isErr() ? failResult.error : null };
        parts = partsAfterToolResult(parts, tc.toolCallId, result);
        await args.storage.updateMessageParts(args.messageId, parts);
        await args.storage.appendEvent({
          sessionId: args.sessionId,
          event: {
            kind: 'agent.tool.completed',
            payload: { toolCallId: tc.toolCallId, status: 'error', summary: ensured.reason },
          },
        });
        out.push({ toolCallId: tc.toolCallId, toolName: tc.toolName, args: tc.args, status: 'error', result });
        continue;
      }
      liveCtx = { ...liveCtx, workingCopyId: ensured.workingCopyId };
    }

    const perCallCtx: ToolContext = { ...liveCtx, toolCallId: tc.toolCallId };
    const dispatched = await dispatchTool(args.tools, tc.toolName, tc.args, perCallCtx);
    let result: unknown;
    let status: 'ok' | 'error';
    if (dispatched.result.isOk()) {
      result = dispatched.result.value;
      status = 'ok';
    } else {
      result = { error: dispatched.result.error };
      status = 'error';
      // Surface tool failures in stdout so operators don't have to grep
      // the events table to see why a turn went sideways. The error
      // already lands in storage via agent.tool.completed below; this is
      // the live-tail companion.
      const e = dispatched.result.error;
      console.warn(
        `[zuno/agent-loop] tool-failed session=${String(args.sessionId)} tool=${tc.toolName} ` +
          `reason=${e.reason} retryable=${String(e.retryable)} args=${summarizeArgs(tc.args)}`,
      );
      // Self-heal stale WC references. The sandbox vendor (or our
      // in-process Map after a gateway restart) reports the WC as
      // unknown — flip workspace_state to 'destroyed' + clear the WC
      // ref so the next turn's lazy-provision callback creates a fresh
      // sandbox. Without this the session stays pinned to a dead WC
      // and every subsequent tool call returns the same error.
      if (e.reason.startsWith('not_provisioned:')) {
        await args.storage.setWorkspaceState(args.sessionId, 'destroyed', null, null);
        liveCtx = { ...liveCtx, workingCopyId: null };
      }
    }
    parts = partsAfterToolResult(parts, tc.toolCallId, result);
    await args.storage.updateMessageParts(args.messageId, parts);

    const completed: AgentEvent = {
      kind: 'agent.tool.completed',
      payload: {
        toolCallId: tc.toolCallId,
        status,
        summary: summarizeResult(result),
        ...(status === 'ok' ? { output: result } : {}),
      },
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
