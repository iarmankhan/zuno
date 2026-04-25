import { z } from 'zod';
import type { AgentEvent } from '@zuno/shared';
import { eventSequence, sessionId } from '@zuno/shared';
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
    kind: z.literal('agent.message.token'),
    payload: z.object({ turnIndex: z.number().int().nonnegative(), delta: z.string() }),
  }),
  z.object({
    kind: z.literal('agent.message.completed'),
    payload: z.object({
      messageId: z.string(),
      role: z.literal('assistant'),
      contentSummary: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.tool.called'),
    payload: z.object({
      toolCallId: z.string(),
      tool: z.string(),
      argsSummary: z.string(),
    }),
  }),
  z.object({
    kind: z.literal('agent.tool.completed'),
    payload: z.object({
      toolCallId: z.string(),
      status: z.enum(['ok', 'error']),
      summary: z.string(),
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
    kind: z.literal('agent.run.failed'),
    payload: z.object({ reason: FailureReasonSchema, retryEligible: z.boolean() }),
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

export function rowToEvent(row: unknown): EventRow {
  const parsed = EventRowSchema.parse(row);
  const eventInput = { kind: parsed.kind, payload: parsed.payload };
  // Zod-parsed type drops branded ids (UserId, MessageId, SessionId, …) inside
  // payloads to bare strings; cast back at the boundary. event-mapper.ts is in
  // the consistent-type-assertions override list.
  const eventResult = AgentEventSchema.parse(eventInput) as AgentEvent;
  return {
    id: parsed.id,
    sessionId: sessionId(parsed.session_id),
    sequence: eventSequence(parsed.sequence),
    event: eventResult,
    createdAt: parsed.created_at,
  };
}

export function validateAgentEvent(e: unknown): AgentEvent {
  return AgentEventSchema.parse(e) as AgentEvent;
}
