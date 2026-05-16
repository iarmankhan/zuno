import { z } from 'zod';
import {
  orgId,
  sessionId,
  serviceAccountId,
  taskId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno-ai/shared';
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
    // lastHeartbeatAt is null for sessions claimed before they ever beat —
    // the reaper now claims NULL-heartbeat fresh sessions (per the worker
    // fix) and writes that null straight through into the JSONB state.
    // Existing sessions with a real heartbeat encode it as an ISO string.
    lastHeartbeatAt: z
      .union([z.string(), z.date(), z.null()])
      .transform((v) => (v === null ? null : typeof v === 'string' ? new Date(v) : v)),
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

// AI SDK v6 UIMessagePart Zod schemas. The shape mirrors AI SDK 6.x's
// UIMessage['parts'][number] discriminated union. We validate at the storage
// boundary on read AND write so garbage parts never reach the agent loop or
// the UI renderer. Strict (no `.passthrough()`) so the inferred output type
// is structurally compatible with AI SDK's UIMessagePart — unknown extra
// fields from a future SDK version get stripped on read.
const TextUIPartSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  state: z.enum(['streaming', 'done']).optional(),
});

const ReasoningUIPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  state: z.enum(['streaming', 'done']).optional(),
});

// v6 represents runtime tool calls as `dynamic-tool` parts. The harness's
// agent loop only emits this variant — TS template-literal `tool-${name}`
// parts are reserved for callers that know the tool keyset at compile time.
// The state enum mirrors `UIToolInvocation` from `ai`.
const DynamicToolUIPartSchema = z.discriminatedUnion('state', [
  z.object({
    type: z.literal('dynamic-tool'),
    toolName: z.string(),
    toolCallId: z.string(),
    state: z.literal('input-streaming'),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal('dynamic-tool'),
    toolName: z.string(),
    toolCallId: z.string(),
    state: z.literal('input-available'),
    input: z.unknown(),
  }),
  z.object({
    type: z.literal('dynamic-tool'),
    toolName: z.string(),
    toolCallId: z.string(),
    state: z.literal('output-available'),
    input: z.unknown(),
    output: z.unknown(),
  }),
  z.object({
    type: z.literal('dynamic-tool'),
    toolName: z.string(),
    toolCallId: z.string(),
    state: z.literal('output-error'),
    input: z.unknown(),
    errorText: z.string(),
  }),
]);

const SourceUrlUIPartSchema = z.object({
  type: z.literal('source-url'),
  sourceId: z.string(),
  url: z.string(),
  title: z.string().optional(),
});

const FileUIPartSchema = z.object({
  type: z.literal('file'),
  mediaType: z.string(),
  url: z.string(),
  filename: z.string().optional(),
});

const StepStartUIPartSchema = z.object({ type: z.literal('step-start') });

const UIMessagePartSchema = z.union([
  TextUIPartSchema,
  ReasoningUIPartSchema,
  DynamicToolUIPartSchema,
  SourceUrlUIPartSchema,
  FileUIPartSchema,
  StepStartUIPartSchema,
]);

const AttachmentSchema = z.object({
  name: z.string().optional(),
  contentType: z.string().optional(),
  url: z.string(),
});

// v6 dropped the 'data' role from UIMessage — only system/user/assistant remain.
const MessageRoleSchema: z.ZodType<MessageRole> = z.enum(['system', 'user', 'assistant']);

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

function toUIMessagePart(p: ZodPart): UIMessagePart {
  switch (p.type) {
    case 'text':
      return p.state !== undefined
        ? { type: 'text', text: p.text, state: p.state }
        : { type: 'text', text: p.text };
    case 'reasoning':
      return p.state !== undefined
        ? { type: 'reasoning', text: p.text, state: p.state }
        : { type: 'reasoning', text: p.text };
    case 'dynamic-tool':
      switch (p.state) {
        case 'input-streaming':
          return {
            type: 'dynamic-tool',
            toolName: p.toolName,
            toolCallId: p.toolCallId,
            state: 'input-streaming',
            input: p.input,
          };
        case 'input-available':
          return {
            type: 'dynamic-tool',
            toolName: p.toolName,
            toolCallId: p.toolCallId,
            state: 'input-available',
            input: p.input,
          };
        case 'output-available':
          return {
            type: 'dynamic-tool',
            toolName: p.toolName,
            toolCallId: p.toolCallId,
            state: 'output-available',
            input: p.input,
            output: p.output,
          };
        case 'output-error':
          return {
            type: 'dynamic-tool',
            toolName: p.toolName,
            toolCallId: p.toolCallId,
            state: 'output-error',
            input: p.input,
            errorText: p.errorText,
          };
      }
      break;
    case 'source-url':
      return p.title !== undefined
        ? { type: 'source-url', sourceId: p.sourceId, url: p.url, title: p.title }
        : { type: 'source-url', sourceId: p.sourceId, url: p.url };
    case 'file':
      return p.filename !== undefined
        ? { type: 'file', mediaType: p.mediaType, url: p.url, filename: p.filename }
        : { type: 'file', mediaType: p.mediaType, url: p.url };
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
  // v6 UIMessage no longer carries top-level `content` or
  // `experimental_attachments`. The harness's storage row still has an
  // `attachments` JSONB column for out-of-band uploads, but those are
  // surfaced via `parseAttachments` rather than the message shape.
  return {
    id: parsed.id,
    role: parsed.role,
    parts,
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
