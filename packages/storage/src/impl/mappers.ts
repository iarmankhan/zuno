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

const WorkspaceStateSchema = z.enum([
  'none',
  'active',
  'idle',
  'paused',
  'archived',
  'destroyed',
]);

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
  workspace_state: WorkspaceStateSchema.default('none'),
  last_activity_at: z.date().default(() => new Date()),
  archive_ref: z.string().nullable().default(null),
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
    workspaceState: parsed.workspace_state,
    lastActivityAt: parsed.last_activity_at,
    archiveRef: parsed.archive_ref,
  };
}

// AI SDK UIMessagePart Zod schemas. The shape mirrors AI SDK 4.3.x's
// UIMessage['parts'][number] discriminated union. We validate at the storage
// boundary on read AND write so garbage parts never reach the agent loop or
// the UI renderer. Strict (no `.passthrough()`) so the inferred output type
// is structurally compatible with AI SDK's UIMessagePart — unknown extra
// fields from a future SDK version get stripped on read.
const TextUIPartSchema = z.object({ type: z.literal('text'), text: z.string() });

const ReasoningDetailSchema = z.union([
  z.object({ type: z.literal('text'), text: z.string(), signature: z.string().optional() }),
  z.object({ type: z.literal('redacted'), data: z.string() }),
]);

const ReasoningUIPartSchema = z.object({
  type: z.literal('reasoning'),
  reasoning: z.string(),
  details: z.array(ReasoningDetailSchema),
});

const ToolInvocationSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('partial-call'),
    toolCallId: z.string(),
    toolName: z.string(),
    args: z.unknown(),
    step: z.number().int().optional(),
  }),
  z.object({
    state: z.literal('call'),
    toolCallId: z.string(),
    toolName: z.string(),
    args: z.unknown(),
    step: z.number().int().optional(),
  }),
  z.object({
    state: z.literal('result'),
    toolCallId: z.string(),
    toolName: z.string(),
    args: z.unknown(),
    result: z.unknown(),
    step: z.number().int().optional(),
  }),
]);

const ToolInvocationUIPartSchema = z.object({
  type: z.literal('tool-invocation'),
  toolInvocation: ToolInvocationSchema,
});

const SourceUIPartSchema = z.object({
  type: z.literal('source'),
  source: z.object({
    sourceType: z.literal('url'),
    id: z.string(),
    url: z.string(),
    title: z.string().optional(),
  }),
});

const FileUIPartSchema = z.object({
  type: z.literal('file'),
  mimeType: z.string(),
  data: z.string(),
});

const StepStartUIPartSchema = z.object({ type: z.literal('step-start') });

const UIMessagePartSchema = z.discriminatedUnion('type', [
  TextUIPartSchema,
  ReasoningUIPartSchema,
  ToolInvocationUIPartSchema,
  SourceUIPartSchema,
  FileUIPartSchema,
  StepStartUIPartSchema,
]);

const AttachmentSchema = z.object({
  name: z.string().optional(),
  contentType: z.string().optional(),
  url: z.string(),
});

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

type ZodPart = z.infer<typeof UIMessagePartSchema>;
type ZodAttachment = z.infer<typeof AttachmentSchema>;
type ZodToolInvocation = z.infer<typeof ToolInvocationSchema>;

// Build an AI SDK ToolInvocation from a Zod-parsed shape. The two types differ
// only in `step?: number` vs `step?: number | undefined` under
// exactOptionalPropertyTypes, so we copy field-by-field with a conditional
// spread for `step`.
function toToolInvocation(inv: ZodToolInvocation): Extract<UIMessagePart, { type: 'tool-invocation' }>['toolInvocation'] {
  switch (inv.state) {
    case 'partial-call':
      return {
        state: 'partial-call',
        toolCallId: inv.toolCallId,
        toolName: inv.toolName,
        args: inv.args,
        ...(inv.step !== undefined ? { step: inv.step } : {}),
      };
    case 'call':
      return {
        state: 'call',
        toolCallId: inv.toolCallId,
        toolName: inv.toolName,
        args: inv.args,
        ...(inv.step !== undefined ? { step: inv.step } : {}),
      };
    case 'result':
      return {
        state: 'result',
        toolCallId: inv.toolCallId,
        toolName: inv.toolName,
        args: inv.args,
        result: inv.result,
        ...(inv.step !== undefined ? { step: inv.step } : {}),
      };
  }
}

type ZodReasoningDetail = z.infer<typeof ReasoningDetailSchema>;
type AIReasoningDetail = Extract<UIMessagePart, { type: 'reasoning' }>['details'][number];

function toReasoningDetail(d: ZodReasoningDetail): AIReasoningDetail {
  if (d.type === 'text') {
    if (d.signature !== undefined) {
      return { type: 'text', text: d.text, signature: d.signature };
    }
    return { type: 'text', text: d.text };
  }
  return { type: 'redacted', data: d.data };
}

function toUIMessagePart(p: ZodPart): UIMessagePart {
  switch (p.type) {
    case 'text':
      return { type: 'text', text: p.text };
    case 'reasoning':
      return {
        type: 'reasoning',
        reasoning: p.reasoning,
        details: p.details.map(toReasoningDetail),
      };
    case 'tool-invocation':
      return { type: 'tool-invocation', toolInvocation: toToolInvocation(p.toolInvocation) };
    case 'source':
      return {
        type: 'source',
        source: {
          sourceType: p.source.sourceType,
          id: p.source.id,
          url: p.source.url,
          ...(p.source.title !== undefined ? { title: p.source.title } : {}),
        },
      };
    case 'file':
      return { type: 'file', mimeType: p.mimeType, data: p.data };
    case 'step-start':
      return { type: 'step-start' };
  }
}

function toAttachment(a: ZodAttachment): Attachment {
  return {
    url: a.url,
    ...(a.name !== undefined ? { name: a.name } : {}),
    ...(a.contentType !== undefined ? { contentType: a.contentType } : {}),
  };
}

function computeContent(parts: readonly UIMessagePart[]): string {
  let out = '';
  for (const p of parts) {
    if (p.type === 'text') out += p.text;
  }
  return out;
}

export function parseUIMessageParts(raw: unknown): readonly UIMessagePart[] {
  const parsed = z.array(UIMessagePartSchema).parse(raw);
  return parsed.map(toUIMessagePart);
}

export function parseAttachments(raw: unknown): readonly Attachment[] {
  const parsed = z.array(AttachmentSchema).parse(raw);
  return parsed.map(toAttachment);
}

export function rowToMessage(row: unknown): Message {
  const parsed = MessageRowSchema.parse(row);
  const parts = parsed.parts.map(toUIMessagePart);
  const message: Message = {
    id: parsed.id,
    role: parsed.role,
    parts,
    content: computeContent(parts),
    createdAt: parsed.created_at,
    ...(parsed.attachments !== null
      ? { experimental_attachments: parsed.attachments.map(toAttachment) }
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
  toolCallId: z.string(),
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
