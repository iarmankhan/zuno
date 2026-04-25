import { z } from 'zod';
import {
  messageId,
  orgId,
  sessionId,
  serviceAccountId,
  taskId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno/shared';
import type { Message, MessagePart, Session, SessionState } from '../interface/index.js';

const SessionStateRowSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pending') }),
  z.object({ kind: z.literal('running') }),
  z.object({ kind: z.literal('waiting_on_children'), childIds: z.array(z.string().uuid()) }),
  z.object({ kind: z.literal('completed') }),
  z.object({ kind: z.literal('failed'), reason: z.string() }),
]);

const ActorKindSchema = z.enum(['user', 'service_account']);

const NumericString = z
  .union([z.string(), z.number()])
  .nullable()
  .transform((v) => (v === null ? null : typeof v === 'string' ? Number(v) : v));

const SessionRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  actor_kind: ActorKindSchema,
  actor_id: z.string().uuid(),
  parent_session_id: z.string().uuid().nullable(),
  workspace_id: z.string().uuid().nullable(),
  working_copy_id: z.string().uuid().nullable(),
  state: SessionStateRowSchema,
  iteration_budget: z.number().int(),
  iterations_used: z.number().int(),
  token_budget_usd: NumericString,
  heartbeat_at: z.date().nullable(),
  started_at: z.date(),
  ended_at: z.date().nullable(),
  end_reason: z.string().nullable(),
});

export function rowToSession(row: unknown): Session {
  const parsed = SessionRowSchema.parse(row);

  const actor =
    parsed.actor_kind === 'user'
      ? ({ kind: 'user', userId: userId(parsed.actor_id) } as const)
      : ({ kind: 'service_account', serviceAccountId: serviceAccountId(parsed.actor_id) } as const);

  const state: SessionState =
    parsed.state.kind === 'waiting_on_children'
      ? { kind: 'waiting_on_children', childIds: parsed.state.childIds.map((id) => taskId(id)) }
      : parsed.state;

  return {
    id: sessionId(parsed.id),
    orgId: orgId(parsed.org_id),
    actor,
    parentSessionId: parsed.parent_session_id !== null ? sessionId(parsed.parent_session_id) : null,
    workspaceId: parsed.workspace_id !== null ? workspaceId(parsed.workspace_id) : null,
    workingCopyId: parsed.working_copy_id !== null ? workingCopyId(parsed.working_copy_id) : null,
    state,
    iterationBudget: parsed.iteration_budget,
    iterationsUsed: parsed.iterations_used,
    tokenBudgetUsd: parsed.token_budget_usd,
    heartbeatAt: parsed.heartbeat_at,
    startedAt: parsed.started_at,
    endedAt: parsed.ended_at,
    endReason: parsed.end_reason,
  };
}

const MessagePartSchema = z.object({
  type: z.enum(['text', 'image', 'tool_call', 'tool_result']),
  content: z.unknown(),
});

const MessageRoleSchema = z.enum(['system', 'user', 'assistant', 'tool']);

const MessageRowSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid(),
  role: MessageRoleSchema,
  content: z.array(MessagePartSchema),
  token_count_in: z.number().int().nullable(),
  token_count_out: z.number().int().nullable(),
  created_at: z.date(),
});

export function rowToMessage(row: unknown): Message {
  const parsed = MessageRowSchema.parse(row);
  const parts: MessagePart[] = parsed.content.map((p) => ({ type: p.type, content: p.content }));
  return {
    id: messageId(parsed.id),
    sessionId: sessionId(parsed.session_id),
    role: parsed.role,
    content: parts,
    tokenCountIn: parsed.token_count_in,
    tokenCountOut: parsed.token_count_out,
    createdAt: parsed.created_at,
  };
}

export function actorToRow(actor: Session['actor']): { actor_kind: 'user' | 'service_account'; actor_id: string } {
  return actor.kind === 'user'
    ? { actor_kind: 'user', actor_id: actor.userId }
    : { actor_kind: 'service_account', actor_id: actor.serviceAccountId };
}

export function sessionStateToJson(state: SessionState): string {
  return JSON.stringify(state);
}
