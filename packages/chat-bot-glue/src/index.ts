// @zuno-ai/chat-bot-glue
//
// Translates between Zuno's `Storage.subscribeEvents` stream and a
// chat-platform thread (Slack, Teams, Discord, …). Lives between the
// platform adapter (`@chat-adapter/slack`) and `@zuno-ai/storage`. Knows
// nothing about a specific platform — the caller passes a `postFn` that
// owns the platform-specific posting (text, card, JSX).
//
// Why a separate package: the api-gateway doesn't need it (its surface is
// SSE, not chat), and inlining inside `apps/chat-bot` would prevent reuse
// from a future Teams adapter.

import type {
  AgentEvent,
  EventSequence,
  FailureReason,
  SessionId,
} from '@zuno-ai/shared';
import type { Storage, EventRow } from '@zuno-ai/storage/interface';

/**
 * Mapping from agent FailureReason → user-facing thread message.
 * Data-driven on purpose: any new FailureReason added to @zuno-ai/shared
 * shows up here as a TS exhaustiveness error; you can't ship a new
 * failure mode without telling chat users what to do about it.
 */
export const RUN_FAILED_USER_MESSAGE: Readonly<Record<FailureReason, string>> = {
  budget_exhausted:
    "Hit the iteration budget. Reply 'continue' with a new task to retry.",
  rate_limited: 'Model rate-limited. Retrying may work in a few minutes.',
  billing_exhausted: 'Model provider out of credits. Org admin: check billing.',
  auth_revoked: 'Auth issue with the model provider. Org admin: rotate the key.',
  auth_rotation_pending: 'Auth rotating; retry in a moment.',
  context_overflow_unrecoverable:
    'Conversation too long even after compaction. Start a new thread.',
  sandbox_unrecoverable: "Sandbox crashed and couldn't recover. Check Daytona logs.",
  cancelled_by_user: 'Cancelled by user.',
  cancelled_by_admin: 'Cancelled by org admin.',
  model_failed: 'Model call failed. Detail in the gateway logs.',
  unknown: 'Run failed for an unrecognized reason. Detail in the gateway logs.',
};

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
  | {
      /**
       * Per-reason failure post. The userMessage is pre-resolved from
       * `RUN_FAILED_USER_MESSAGE[reason]` so callers can render it
       * verbatim; `reason` ships alongside for callers that want to
       * branch on it (e.g. attaching a "retry now" button only for
       * rate_limited / auth_rotation_pending).
       */
      readonly kind: 'run_failed';
      readonly reason: FailureReason;
      readonly userMessage: string;
    };

export type ChatBotVerbosity = 'quiet' | 'verbose';

export interface BridgeArgs {
  readonly storage: Storage;
  readonly sessionId: SessionId;
  readonly verbosity: ChatBotVerbosity;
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
  /** Optional per-event hook for caller-owned side effects like cleanup. */
  readonly onEventProcessed?: (row: EventRow) => Promise<void> | void;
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
    const out = renderEventToPost(row, args.verbosity);
    if (out !== null) {
      try {
        await args.post(out);
      } catch (e) {
        logger.warn(`bridgeAgentEventsToThread: post failed: ${stringifyError(e)}`);
      }
    }
    if (args.onEventProcessed !== undefined) {
      try {
        await args.onEventProcessed(row);
      } catch (e) {
        logger.warn(`bridgeAgentEventsToThread: onEventProcessed failed: ${stringifyError(e)}`);
      }
    }
  }
}

/**
 * Pure mapping from an agent event row to (at most one) thread post. Most
 * event kinds map to nothing — the chat surface doesn't need to render
 * every internal transition. Returning `null` means "skip this row".
 */
export function renderEventToPost(row: EventRow, verbosity: ChatBotVerbosity): ThreadPost | null {
  return renderEvent(row.event, verbosity);
}

export function renderEvent(event: AgentEvent, verbosity: ChatBotVerbosity = 'verbose'): ThreadPost | null {
  if (verbosity === 'quiet') {
    switch (event.kind) {
      case 'agent.turn.started':
        return { kind: 'typing' };
      case 'agent.message.completed':
        // v6 emits one assistant message per LLM-call cycle. Tool-call-only
        // turns have empty text — Slack rejects empty `chat.postMessage`
        // with `no_text`, so skip the post entirely.
        if (event.payload.text.trim().length === 0) return null;
        return { kind: 'text', text: event.payload.text };
      case 'agent.run.failed':
        return {
          kind: 'run_failed',
          reason: event.payload.reason,
          userMessage: RUN_FAILED_USER_MESSAGE[event.payload.reason],
        };
      // agent.run.completed: the final assistant message already rendered
      // via agent.message.completed; an extra "run completed" post is just
      // noise. Verbose mode drops it for the same reason.
      default:
        return null;
    }
  }
  switch (event.kind) {
    case 'agent.message.completed':
      if (event.payload.text.trim().length === 0) return null;
      return { kind: 'text', text: event.payload.text };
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
      // Final assistant message already rendered via agent.message.completed;
      // a separate "run completed" post is just noise in the thread.
      return null;
    case 'agent.run.failed':
      return {
        kind: 'run_failed',
        reason: event.payload.reason,
        userMessage: RUN_FAILED_USER_MESSAGE[event.payload.reason],
      };
    // The remainder are intentional no-ops at the chat surface — they're
    // observability detail (tokens streaming, cost updates, sub-agent
    // dispatch, run.warning, run.split, run.created). The dashboard
    // surfaces them; the chat thread doesn't.
    case 'agent.run.created':
    case 'agent.message.text_start':
    case 'agent.message.token':
    case 'agent.message.text_end':
    case 'agent.subagent.dispatched':
    case 'agent.subagent.completed':
    case 'agent.run.waiting_on_children':
    case 'agent.run.warning':
    case 'agent.run.cost_update':
    case 'agent.run.split':
    case 'agent.run.lifecycle':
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
