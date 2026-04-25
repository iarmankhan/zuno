import { z } from 'zod';
import {
  orgId,
  sessionId,
  serviceAccountId,
  taskId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno/shared';
import type {
  Attachment,
  Message,
  MessageRole,
  Session,
  SessionState,
  Task,
  TaskBrief,
  TaskStatus,
  UIMessagePart,
} from '../interface/index.js';

const SessionStateRowSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('pending') }),
  z.object({ kind: z.literal('running') }),
  z.object({ kind: z.literal('waiting_on_children'), childIds: z.array(z.string().uuid()) }),
  z.object({ kind: z.literal('completed') }),
  z.object({ kind: z.literal('failed'), reason: z.string() }),
  z.object({
    kind: z.literal('worker_lost'),
    lastHeartbeatAt: z.union([z.string(), z.date()]).transform((v) => (typeof v === 'string' ? new Date(v) : v)),
  }),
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

// AI SDK UIMessagePart Zod schemas. The shape mirrors AI SDK 4.3.x's
// UIMessage['parts'][number] discriminated union. We validate at the storage
// boundary on read AND write so garbage parts never reach the agent loop or
// the UI renderer. Schemas use `.passthrough()` to forward AI SDK fields we
// don't model explicitly (forward compat across patch versions).
const TextUIPartSchema = z
  .object({ type: z.literal('text'), text: z.string() })
  .passthrough();

const ReasoningDetailSchema = z.union([
  z.object({ type: z.literal('text'), text: z.string(), signature: z.string().optional() }).passthrough(),
  z.object({ type: z.literal('redacted'), data: z.string() }).passthrough(),
]);

const ReasoningUIPartSchema = z
  .object({
    type: z.literal('reasoning'),
    reasoning: z.string(),
    details: z.array(ReasoningDetailSchema).optional(),
  })
  .passthrough();

const ToolInvocationSchema = z.discriminatedUnion('state', [
  z
    .object({
      state: z.literal('partial-call'),
      toolCallId: z.string(),
      toolName: z.string(),
      args: z.unknown(),
      step: z.number().int().optional(),
    })
    .passthrough(),
  z
    .object({
      state: z.literal('call'),
      toolCallId: z.string(),
      toolName: z.string(),
      args: z.unknown(),
      step: z.number().int().optional(),
    })
    .passthrough(),
  z
    .object({
      state: z.literal('result'),
      toolCallId: z.string(),
      toolName: z.string(),
      args: z.unknown(),
      result: z.unknown(),
      step: z.number().int().optional(),
    })
    .passthrough(),
]);

const ToolInvocationUIPartSchema = z
  .object({ type: z.literal('tool-invocation'), toolInvocation: ToolInvocationSchema })
  .passthrough();

const SourceUIPartSchema = z
  .object({
    type: z.literal('source'),
    source: z
      .object({
        sourceType: z.literal('url'),
        id: z.string(),
        url: z.string(),
        title: z.string().optional(),
        providerMetadata: z.unknown().optional(),
      })
      .passthrough(),
  })
  .passthrough();

const FileUIPartSchema = z
  .object({ type: z.literal('file'), mimeType: z.string(), data: z.string() })
  .passthrough();

const StepStartUIPartSchema = z.object({ type: z.literal('step-start') }).passthrough();

const UIMessagePartSchema = z.discriminatedUnion('type', [
  TextUIPartSchema,
  ReasoningUIPartSchema,
  ToolInvocationUIPartSchema,
  SourceUIPartSchema,
  FileUIPartSchema,
  StepStartUIPartSchema,
]);

const AttachmentSchema = z
  .object({
    name: z.string().optional(),
    contentType: z.string().optional(),
    url: z.string(),
  })
  .passthrough();

const MessageRoleSchema: z.ZodType<MessageRole> = z.enum(['system', 'user', 'assistant', 'data']);

const MessageRowSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string().uuid(),
  role: MessageRoleSchema,
  parts: z.array(UIMessagePartSchema),
  attachments: z.array(AttachmentSchema).nullable(),
  token_count_in: z.number().int().nullable(),
  token_count_out: z.number().int().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});

function computeContent(parts: readonly UIMessagePart[]): string {
  return parts
    .filter((p): p is Extract<UIMessagePart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('');
}

export function parseUIMessageParts(raw: unknown): readonly UIMessagePart[] {
  return z.array(UIMessagePartSchema).parse(raw) as readonly UIMessagePart[];
}

export function parseAttachments(raw: unknown): readonly Attachment[] {
  return z.array(AttachmentSchema).parse(raw) as readonly Attachment[];
}

export function rowToMessage(row: unknown): Message {
  const parsed = MessageRowSchema.parse(row);
  const parts = parsed.parts as readonly UIMessagePart[];
  const message: Message = {
    id: parsed.id,
    role: parsed.role,
    parts: [...parts],
    content: computeContent(parts),
    createdAt: parsed.created_at,
    ...(parsed.attachments !== null
      ? { experimental_attachments: parsed.attachments as readonly Attachment[] as Attachment[] }
      : {}),
  };
  return message;
}

export function actorToRow(actor: Session['actor']): { actor_kind: 'user' | 'service_account'; actor_id: string } {
  return actor.kind === 'user'
    ? { actor_kind: 'user', actor_id: actor.userId }
    : { actor_kind: 'service_account', actor_id: actor.serviceAccountId };
}

export function sessionStateToJson(state: SessionState): string {
  return JSON.stringify(state);
}

const TaskBriefSchema: z.ZodType<TaskBrief> = z.object({
  goal: z.string(),
  context: z.string(),
  toolsets: z.array(z.string()),
  isolated: z.boolean(),
});

const TaskStatusSchema: z.ZodType<TaskStatus> = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
]);

const TaskRowSchema = z.object({
  id: z.string().uuid(),
  parent_session_id: z.string().uuid(),
  child_session_id: z.string().uuid().nullable(),
  brief: TaskBriefSchema,
  status: TaskStatusSchema,
  artifact_path: z.string().nullable(),
  one_line_note: z.string().nullable(),
  attempt_count: z.number().int(),
  created_at: z.date(),
  ended_at: z.date().nullable(),
});

export function rowToTask(row: unknown): Task {
  const parsed = TaskRowSchema.parse(row);
  return {
    id: taskId(parsed.id),
    parentSessionId: sessionId(parsed.parent_session_id),
    childSessionId: parsed.child_session_id !== null ? sessionId(parsed.child_session_id) : null,
    brief: parsed.brief,
    status: parsed.status,
    artifactPath: parsed.artifact_path,
    oneLineNote: parsed.one_line_note,
    attemptCount: parsed.attempt_count,
    createdAt: parsed.created_at,
    endedAt: parsed.ended_at,
  };
}
