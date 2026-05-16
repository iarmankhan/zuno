import { z } from 'zod';
import type { Actor, AgentEvent } from '@zuno-ai/shared';
import {
  eventSequence,
  messageId,
  serviceAccountId,
  sessionId,
  userId,
} from '@zuno-ai/shared';
import type { EventRow } from '../interface/index.js';

const ActorSchema = z.union([
  z.object({ kind: z.literal('user'), userId: z.string() }),
  z.object({ kind: z.literal('service_account'), serviceAccountId: z.string() }),
]);

const FailureReasonSchema = z.enum([
  'budget_exhausted',
  'sandbox_unrecoverable',
  'auth_revoked',
  'auth_rotation_pending',
  'context_overflow_unrecoverable',
  'cancelled_by_user',
  'cancelled_by_admin',
  'unknown',
]);

export const AgentEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('agent.run.created'),
    payload: z.object({
      actor: ActorSchema,
      promptPreview: z.string(),
      parentSessionId: z.string().optional(),
    }),
  }),
  z.object({
    kind: z.literal('agent.turn.started'),
    payload: z.object({ turnIndex: z.number().int().nonnegative() }),
  }),
  z.object({
    kind: z.literal('agent.message.text_start'),
    payload: z.object({ turnIndex: z.number().int().nonnegative(), textPartId: z.string() }),
  }),
  z.object({
    kind: z.literal('agent.message.token'),
    payload: z.object({
      turnIndex: z.number().int().nonnegative(),
      textPartId: z.string(),
      delta: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.message.text_end'),
    payload: z.object({ turnIndex: z.number().int().nonnegative(), textPartId: z.string() }),
  }),
  z.object({
    kind: z.literal('agent.message.completed'),
    payload: z.object({
      messageId: z.string(),
      role: z.literal('assistant'),
      text: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.tool.called'),
    payload: z.object({
      toolCallId: z.string(),
      tool: z.string(),
      argsSummary: z.string(),
      input: z.unknown().optional(),
    }),
  }),
  z.object({
    kind: z.literal('agent.tool.completed'),
    payload: z.object({
      toolCallId: z.string(),
      status: z.enum(['ok', 'error']),
      summary: z.string(),
      output: z.unknown().optional(),
    }),
  }),
  z.object({
    kind: z.literal('agent.subagent.dispatched'),
    payload: z.object({ childSessionId: z.string(), brief: z.string() }),
  }),
  z.object({
    kind: z.literal('agent.subagent.completed'),
    payload: z.object({
      childSessionId: z.string(),
      status: z.enum(['ok', 'failed']),
      artifactPath: z.string().nullable(),
      oneLineNote: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.plan.updated'),
    payload: z.object({
      planPath: z.string(),
      checkboxesDone: z.number().int().nonnegative(),
      checkboxesTotal: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('agent.run.waiting_on_children'),
    payload: z.object({ childSessionIds: z.array(z.string()) }),
  }),
  z.object({
    kind: z.literal('agent.run.warning'),
    payload: z.object({ reason: z.string(), retryEligible: z.boolean() }),
  }),
  z.object({
    kind: z.literal('agent.run.cost_update'),
    payload: z.object({
      totalUsd: z.number(),
      tokensIn: z.number().int().nonnegative(),
      tokensOut: z.number().int().nonnegative(),
      sandboxSeconds: z.number().nonnegative(),
    }),
  }),
  z.object({
    kind: z.literal('agent.run.completed'),
    payload: z.object({ finalMessageId: z.string(), artifacts: z.array(z.string()) }),
  }),
  z.object({
    kind: z.literal('agent.run.split'),
    payload: z.object({
      parentSessionId: z.string(),
      childSessionId: z.string(),
      summary: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.run.failed'),
    payload: z.object({ reason: FailureReasonSchema, retryEligible: z.boolean() }),
  }),
  z.object({
    kind: z.literal('agent.run.lifecycle'),
    payload: z.object({
      op: z.enum([
        'createWorkingCopy',
        'pauseWorkingCopy',
        'resumeWorkingCopy',
        'archiveWorkingCopy',
        'restoreFromArchive',
        'destroyWorkingCopy',
      ]),
      durationMs: z.number().int().nonnegative(),
      success: z.boolean(),
    }),
  }),
]);

const EventRowSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid(),
  sequence: z.union([z.string(), z.number()]).transform((v) => (typeof v === 'string' ? Number(v) : v)),
  kind: z.string(),
  payload: z.unknown(),
  created_at: z.date(),
});

type ZodAgentEvent = z.infer<typeof AgentEventSchema>;
type ZodActor = z.infer<typeof ActorSchema>;

function toActor(a: ZodActor): Actor {
  if (a.kind === 'user') return { kind: 'user', userId: userId(a.userId) };
  return { kind: 'service_account', serviceAccountId: serviceAccountId(a.serviceAccountId) };
}

// Zod-parsed events have plain strings where AgentEvent uses branded ids
// (MessageId, SessionId, UserId, ServiceAccountId). This converter brands
// each event variant explicitly so the resulting AgentEvent is properly typed
// without an `as` cast.
function toAgentEvent(e: ZodAgentEvent): AgentEvent {
  switch (e.kind) {
    case 'agent.run.created':
      return {
        kind: 'agent.run.created',
        payload: {
          actor: toActor(e.payload.actor),
          promptPreview: e.payload.promptPreview,
          ...(e.payload.parentSessionId !== undefined
            ? { parentSessionId: sessionId(e.payload.parentSessionId) }
            : {}),
        },
      };
    case 'agent.turn.started':
      return { kind: 'agent.turn.started', payload: { turnIndex: e.payload.turnIndex } };
    case 'agent.message.text_start':
      return {
        kind: 'agent.message.text_start',
        payload: { turnIndex: e.payload.turnIndex, textPartId: e.payload.textPartId },
      };
    case 'agent.message.token':
      return {
        kind: 'agent.message.token',
        payload: {
          turnIndex: e.payload.turnIndex,
          textPartId: e.payload.textPartId,
          delta: e.payload.delta,
        },
      };
    case 'agent.message.text_end':
      return {
        kind: 'agent.message.text_end',
        payload: { turnIndex: e.payload.turnIndex, textPartId: e.payload.textPartId },
      };
    case 'agent.message.completed':
      return {
        kind: 'agent.message.completed',
        payload: {
          messageId: messageId(e.payload.messageId),
          role: 'assistant',
          text: e.payload.text,
        },
      };
    case 'agent.tool.called':
      return {
        kind: 'agent.tool.called',
        payload: {
          toolCallId: e.payload.toolCallId,
          tool: e.payload.tool,
          argsSummary: e.payload.argsSummary,
          ...(e.payload.input !== undefined ? { input: e.payload.input } : {}),
        },
      };
    case 'agent.tool.completed':
      return {
        kind: 'agent.tool.completed',
        payload: {
          toolCallId: e.payload.toolCallId,
          status: e.payload.status,
          summary: e.payload.summary,
          ...(e.payload.output !== undefined ? { output: e.payload.output } : {}),
        },
      };
    case 'agent.subagent.dispatched':
      return {
        kind: 'agent.subagent.dispatched',
        payload: { childSessionId: sessionId(e.payload.childSessionId), brief: e.payload.brief },
      };
    case 'agent.subagent.completed':
      return {
        kind: 'agent.subagent.completed',
        payload: {
          childSessionId: sessionId(e.payload.childSessionId),
          status: e.payload.status,
          artifactPath: e.payload.artifactPath,
          oneLineNote: e.payload.oneLineNote,
        },
      };
    case 'agent.plan.updated':
      return {
        kind: 'agent.plan.updated',
        payload: {
          planPath: e.payload.planPath,
          checkboxesDone: e.payload.checkboxesDone,
          checkboxesTotal: e.payload.checkboxesTotal,
        },
      };
    case 'agent.run.waiting_on_children':
      return {
        kind: 'agent.run.waiting_on_children',
        payload: { childSessionIds: e.payload.childSessionIds.map((s) => sessionId(s)) },
      };
    case 'agent.run.warning':
      return {
        kind: 'agent.run.warning',
        payload: { reason: e.payload.reason, retryEligible: e.payload.retryEligible },
      };
    case 'agent.run.cost_update':
      return {
        kind: 'agent.run.cost_update',
        payload: {
          totalUsd: e.payload.totalUsd,
          tokensIn: e.payload.tokensIn,
          tokensOut: e.payload.tokensOut,
          sandboxSeconds: e.payload.sandboxSeconds,
        },
      };
    case 'agent.run.completed':
      return {
        kind: 'agent.run.completed',
        payload: {
          finalMessageId: messageId(e.payload.finalMessageId),
          artifacts: [...e.payload.artifacts],
        },
      };
    case 'agent.run.split':
      return {
        kind: 'agent.run.split',
        payload: {
          parentSessionId: sessionId(e.payload.parentSessionId),
          childSessionId: sessionId(e.payload.childSessionId),
          summary: e.payload.summary,
        },
      };
    case 'agent.run.failed':
      return {
        kind: 'agent.run.failed',
        payload: { reason: e.payload.reason, retryEligible: e.payload.retryEligible },
      };
    case 'agent.run.lifecycle':
      return {
        kind: 'agent.run.lifecycle',
        payload: {
          op: e.payload.op,
          durationMs: e.payload.durationMs,
          success: e.payload.success,
        },
      };
  }
}

export function rowToEvent(row: unknown): EventRow {
  const parsed = EventRowSchema.parse(row);
  const eventInput = { kind: parsed.kind, payload: parsed.payload };
  const zEvent = AgentEventSchema.parse(eventInput);
  return {
    id: parsed.id,
    sessionId: sessionId(parsed.session_id),
    sequence: eventSequence(parsed.sequence),
    event: toAgentEvent(zEvent),
    createdAt: parsed.created_at,
  };
}

export function validateAgentEvent(e: unknown): AgentEvent {
  return toAgentEvent(AgentEventSchema.parse(e));
}
