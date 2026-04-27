// @zuno/chat-bot-glue
//
// Translates between Zuno's `Storage.subscribeEvents` stream and a
// chat-platform thread (Slack, Teams, Discord, …). Lives between the
// platform adapter (`@chat-adapter/slack`) and `@zuno/storage`. Knows
// nothing about a specific platform — the caller passes a `postFn` that
// owns the platform-specific posting (text, card, JSX).
//
// Why a separate package: the api-gateway doesn't need it (its surface is
// SSE, not chat), and inlining inside `apps/chat-bot` would prevent reuse
// from a future Teams adapter.

import type { AgentEvent, EventSequence, SessionId } from '@zuno/shared';
import type { Storage, EventRow } from '@zuno/storage/interface';

/**
 * What the caller-provided `post` function must accept. The glue package
 * builds these from incoming agent events; the caller renders them via the
 * Chat SDK adapter for a specific platform.
 */
export type ThreadPost =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'plan_card';
      readonly planPath: string;
      readonly checkboxesDone: number;
      readonly checkboxesTotal: number;
    }
  | {
      readonly kind: 'tool_called';
      readonly tool: string;
      readonly argsSummary: string;
    }
  | { readonly kind: 'tool_completed'; readonly tool: string; readonly status: 'ok' | 'error'; readonly summary: string }
  /**
   * "Bot is doing something" indicator. Rendered as a typing dot on
   * platforms that support it (Slack auto-clears after ~10s); other
   * platforms can ignore. Re-emitted on every turn.
   */
  | { readonly kind: 'typing' }
  | { readonly kind: 'run_terminal'; readonly status: 'completed' | 'failed'; readonly detail: string };

export interface BridgeArgs {
  readonly storage: Storage;
  readonly sessionId: SessionId;
  /**
   * Caller's platform-specific poster. Returns when the post settles.
   * Errors are caught + logged; bridging continues so a single failed
   * post doesn't kill the stream.
   */
  readonly post: (out: ThreadPost) => Promise<void>;
  /**
   * Resume cursor — when bridging restarts after a worker crash, set this
   * to the last sequence number rendered into the thread so we don't
   * double-post.
   */
  readonly after?: EventSequence;
  /** Optional logger for transient post failures. Defaults to no-op. */
  readonly logger?: { warn: (msg: string) => void };
}

/**
 * Subscribe to the session's event stream and render each agent event as
 * a thread post via the caller's `post` function. Resolves when the
 * stream ends (session terminal). Cancellation: caller passes a
 * `signal` via `Storage.subscribeEvents` upstream — this glue doesn't
 * own a signal of its own.
 */
export async function bridgeAgentEventsToThread(args: BridgeArgs): Promise<void> {
  const logger = args.logger ?? { warn: () => undefined };
  for await (const row of args.storage.subscribeEvents(args.sessionId, args.after)) {
    const out = renderEventToPost(row);
    if (out === null) continue;
    try {
      await args.post(out);
    } catch (e) {
      logger.warn(`bridgeAgentEventsToThread: post failed: ${stringifyError(e)}`);
    }
  }
}

/**
 * Pure mapping from an agent event row to (at most one) thread post. Most
 * event kinds map to nothing — the chat surface doesn't need to render
 * every internal transition. Returning `null` means "skip this row".
 */
export function renderEventToPost(row: EventRow): ThreadPost | null {
  return renderEvent(row.event);
}

export function renderEvent(event: AgentEvent): ThreadPost | null {
  switch (event.kind) {
    case 'agent.message.completed':
      return { kind: 'text', text: event.payload.contentSummary };
    case 'agent.turn.started':
      // Re-assert "bot is working" on every turn. Slack's typing
      // indicator self-clears after ~10s, so the bridge keeps it warm
      // by emitting one of these every turn.
      return { kind: 'typing' };
    case 'agent.tool.called':
      // Most tool calls are too chatty for the thread (read/write/edit/
      // glob/fetch fire constantly). Bash specifically is the only
      // user-visible tool worth surfacing — users want to see what
      // command's about to run.
      if (event.payload.tool === 'bash') {
        return {
          kind: 'tool_called',
          tool: 'bash',
          argsSummary: event.payload.argsSummary,
        };
      }
      return null;
    case 'agent.tool.completed':
      return {
        kind: 'tool_completed',
        tool: 'tool',
        status: event.payload.status,
        summary: event.payload.summary,
      };
    case 'agent.plan.updated':
      return {
        kind: 'plan_card',
        planPath: event.payload.planPath,
        checkboxesDone: event.payload.checkboxesDone,
        checkboxesTotal: event.payload.checkboxesTotal,
      };
    case 'agent.run.completed':
      return { kind: 'run_terminal', status: 'completed', detail: 'run completed' };
    case 'agent.run.failed':
      return {
        kind: 'run_terminal',
        status: 'failed',
        detail: `run failed: ${event.payload.reason}`,
      };
    // The remainder are intentional no-ops at the chat surface — they're
    // observability detail (tokens streaming, cost updates, sub-agent
    // dispatch, run.warning, run.split, run.created). The dashboard
    // surfaces them; the chat thread doesn't.
    case 'agent.run.created':
    case 'agent.message.token':
    case 'agent.subagent.dispatched':
    case 'agent.subagent.completed':
    case 'agent.run.waiting_on_children':
    case 'agent.run.warning':
    case 'agent.run.cost_update':
    case 'agent.run.split':
      return null;
  }
}

function stringifyError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}
