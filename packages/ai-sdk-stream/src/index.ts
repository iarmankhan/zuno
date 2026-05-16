import { UI_MESSAGE_STREAM_HEADERS, type UIMessageChunk } from 'ai';
import type { AgentEvent } from '@zuno-ai/shared';
import type { EventRow } from '@zuno-ai/storage/interface';

export { UI_MESSAGE_STREAM_HEADERS };

/**
 * Pure translator from a Zuno `AgentEvent` to zero or more AI SDK v6
 * `UIMessageChunk`s. Side-effect free; tested in isolation.
 *
 * Returns an empty array when the event is observability-only and has
 * no place on the wire (e.g. `agent.run.lifecycle`, `agent.message.completed`
 * — the latter is reconstructable from `text-delta`s).
 *
 * Old events (rows persisted before tool-event payloads grew `input` /
 * `output`) lose nothing important: the FE renders the legacy
 * `argsSummary` / `summary` strings as the structured input / output
 * value, so the wire is never blocked on missing fields.
 */
export function translateEvent(event: AgentEvent): readonly UIMessageChunk[] {
  switch (event.kind) {
    case 'agent.run.created':
      return [
        {
          type: 'start',
          messageMetadata: {
            actor: event.payload.actor,
            promptPreview: event.payload.promptPreview,
            ...(event.payload.parentSessionId !== undefined
              ? { parentSessionId: event.payload.parentSessionId }
              : {}),
          },
        },
      ];

    case 'agent.turn.started':
      return [{ type: 'start-step' }];

    case 'agent.message.text_start':
      return [{ type: 'text-start', id: event.payload.textPartId }];

    case 'agent.message.token':
      return [
        {
          type: 'text-delta',
          id: event.payload.textPartId,
          delta: event.payload.delta,
        },
      ];

    case 'agent.message.text_end':
      return [{ type: 'text-end', id: event.payload.textPartId }];

    case 'agent.message.completed':
      // Final text is reconstructable from the text-delta stream and
      // already persisted in `messages.parts` via updateMessageParts.
      // No wire-side equivalent.
      return [];

    case 'agent.tool.called':
      return [
        {
          type: 'tool-input-available',
          toolCallId: event.payload.toolCallId,
          toolName: event.payload.tool,
          // Fall back to the summary string when an old row lacks the
          // structured input field; the FE still gets *something* to
          // render rather than silently emitting nothing.
          input: event.payload.input ?? event.payload.argsSummary,
        },
      ];

    case 'agent.tool.completed':
      if (event.payload.status === 'error') {
        return [
          {
            type: 'tool-output-error',
            toolCallId: event.payload.toolCallId,
            errorText: event.payload.summary,
          },
        ];
      }
      return [
        {
          type: 'tool-output-available',
          toolCallId: event.payload.toolCallId,
          output: event.payload.output ?? event.payload.summary,
        },
      ];

    case 'agent.subagent.dispatched':
      return [
        {
          type: 'data-zuno-subagent-dispatched',
          data: {
            childSessionId: event.payload.childSessionId,
            brief: event.payload.brief,
          },
        },
      ];

    case 'agent.subagent.completed':
      return [
        {
          type: 'data-zuno-subagent-completed',
          data: {
            childSessionId: event.payload.childSessionId,
            status: event.payload.status,
            artifactPath: event.payload.artifactPath,
            oneLineNote: event.payload.oneLineNote,
          },
        },
      ];

    case 'agent.plan.updated':
      return [
        {
          type: 'data-zuno-plan-updated',
          data: {
            planPath: event.payload.planPath,
            checkboxesDone: event.payload.checkboxesDone,
            checkboxesTotal: event.payload.checkboxesTotal,
          },
        },
      ];

    case 'agent.run.waiting_on_children':
      return [
        {
          type: 'data-zuno-waiting-on-children',
          data: { childSessionIds: event.payload.childSessionIds },
        },
      ];

    case 'agent.run.warning':
      return [
        {
          type: 'data-zuno-warning',
          data: {
            reason: event.payload.reason,
            retryEligible: event.payload.retryEligible,
          },
        },
      ];

    case 'agent.run.cost_update':
      return [
        {
          type: 'data-zuno-cost-update',
          data: {
            totalUsd: event.payload.totalUsd,
            tokensIn: event.payload.tokensIn,
            tokensOut: event.payload.tokensOut,
            sandboxSeconds: event.payload.sandboxSeconds,
          },
        },
      ];

    case 'agent.run.split':
      return [
        {
          type: 'data-zuno-run-split',
          data: {
            parentSessionId: event.payload.parentSessionId,
            childSessionId: event.payload.childSessionId,
            summary: event.payload.summary,
          },
        },
      ];

    case 'agent.run.completed':
      return [
        {
          type: 'finish',
          finishReason: 'stop',
          messageMetadata: {
            finalMessageId: event.payload.finalMessageId,
            artifacts: event.payload.artifacts,
          },
        },
      ];

    case 'agent.run.failed':
      return [{ type: 'error', errorText: event.payload.reason }];

    case 'agent.run.lifecycle':
      // Sandbox timing telemetry. Storage-only; reachable by future
      // Langfuse forwarder via `subscribeEvents`. Drops from the wire.
      return [];
  }
}

/**
 * Returns true when the event ends the stream from the FE's perspective.
 * The framer emits `[DONE]` after the chunk(s) for these events and
 * stops iterating (which `iterator.return()`s the upstream subscription).
 */
export function isTerminalEvent(event: AgentEvent): boolean {
  return (
    event.kind === 'agent.run.completed' ||
    event.kind === 'agent.run.failed' ||
    event.kind === 'agent.run.split'
  );
}

/**
 * Async generator that consumes EventRows and yields UIMessageChunks.
 * Stops yielding (and lets the upstream iterator resolve) after a
 * terminal event.
 */
export async function* eventsToChunks(
  iter: AsyncIterable<EventRow>,
): AsyncGenerator<UIMessageChunk> {
  for await (const row of iter) {
    for (const chunk of translateEvent(row.event)) {
      yield chunk;
    }
    if (isTerminalEvent(row.event)) return;
  }
}

/**
 * SSE framer matching the v6 `JsonToSseTransformStream` byte shape:
 *   data: <json>\n\n
 * …and writing `data: [DONE]\n\n` once the source finishes.
 */
export async function* frameAsSse(
  chunks: AsyncIterable<UIMessageChunk>,
): AsyncGenerator<string> {
  for await (const chunk of chunks) {
    yield `data: ${JSON.stringify(chunk)}\n\n`;
  }
  yield `data: [DONE]\n\n`;
}

/**
 * One-shot helper that ties the two layers together. Use this from
 * the route handler.
 */
export function streamUIMessageWire(
  iter: AsyncIterable<EventRow>,
): AsyncGenerator<string> {
  return frameAsSse(eventsToChunks(iter));
}
