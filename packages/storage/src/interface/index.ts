import type { Result } from 'neverthrow';
import type { UIMessage } from 'ai';
import type {
  Actor,
  AgentEvent,
  EventSequence,
  MemoryDraftId,
  MemoryEntryId,
  MessageId,
  OrgId,
  ScheduleId,
  SessionId,
  TaskId,
  UserId,
  WorkingCopyId,
  WorkspaceId,
} from '@zuno-ai/shared';

// Storage = render shape: messages are persisted in AI SDK UIMessage form so
// useChat / AI Elements consume them with no converter at the read boundary.
export type Message = UIMessage;
export type MessageRole = UIMessage['role'];
export type UIMessagePart = UIMessage['parts'][number];

// AI SDK v6 dropped `experimental_attachments` from UIMessage — files now
// live as `FileUIPart`s inside `parts`. We keep our own minimal Attachment
// type for the `messages.attachments` JSONB column on the storage row,
// which still records out-of-band file uploads independent of message
// parts. Mappers will project this into a `file` part at read time once
// the v6 part shape lands (commit 3).
export interface Attachment {
  readonly url: string;
  readonly name?: string;
  readonly contentType?: string;
}

export type StorageError =
  | { readonly kind: 'not_found'; readonly resource: string; readonly id: string }
  | { readonly kind: 'conflict'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string }
  | { readonly kind: 'invariant_violation'; readonly reason: string };

export type SessionState =
  | { readonly kind: 'pending' }
  | { readonly kind: 'running' }
  | { readonly kind: 'waiting_on_children'; readonly childIds: readonly TaskId[] }
  | { readonly kind: 'completed' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'worker_lost'; readonly lastHeartbeatAt: Date | null };

/**
 * Sandbox-workspace lifecycle state per #50 Pattern A. The sandbox is
 * provisioned lazily (first sandbox-touching tool call) and torn down
 * by the lifecycle janitor on idle thresholds, NOT on session
 * completion. The state lives on the session row, not on workspaces, so
 * a session that crashes mid-bridge can be resumed by reading just one
 * row.
 *
 * - `none`      : no working copy yet — pure-LLM turns never leave this
 * - `active`    : working copy exists and was used in the last turn
 * - `idle`      : completed cleanly; last_activity_at counts down to pause
 * - `paused`    : sandbox stopped but archive intact (Daytona stop / docker stop)
 * - `archived`  : working copy destroyed; archive_ref points at filesystem state
 * - `destroyed` : nothing remains; resume via a fresh provision (conversation context still in messages)
 */
export type WorkspaceState = 'none' | 'active' | 'idle' | 'paused' | 'archived' | 'destroyed';

export interface Session {
  readonly id: SessionId;
  readonly orgId: OrgId;
  readonly actor: Actor;
  readonly parentSessionId: SessionId | null;
  readonly workspaceId: WorkspaceId | null;
  readonly workingCopyId: WorkingCopyId | null;
  readonly state: SessionState;
  readonly iterationBudget: number;
  readonly iterationsUsed: number;
  readonly tokenBudgetUsd: number | null;
  readonly heartbeatAt: Date | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly endReason: string | null;
  readonly workspaceState: WorkspaceState;
  /** Wall-clock timestamp of the last user message OR turn boundary. Drives the lifecycle janitor. */
  readonly lastActivityAt: Date;
  /**
   * Vendor-side archive handle (Daytona archive id / E2B object key /
   * Docker image tag). Opaque to the harness; only the sandbox impl
   * that wrote it knows how to restore from it. `null` when the
   * working copy isn't archived.
   */
  readonly archiveRef: string | null;
}

export interface CreateSessionInput {
  readonly orgId: OrgId;
  readonly actor: Actor;
  readonly parentSessionId?: SessionId;
  readonly workspaceId?: WorkspaceId;
  readonly iterationBudget?: number;
  readonly tokenBudgetUsd?: number;
}

export interface AppendMessageInput {
  readonly sessionId: SessionId;
  readonly role: MessageRole;
  readonly parts: readonly UIMessagePart[];
  readonly attachments?: readonly Attachment[];
  readonly tokenCountIn?: number;
  readonly tokenCountOut?: number;
}

export interface TaskBrief {
  readonly goal: string;
  readonly context: string;
  readonly toolsets: readonly string[];
  readonly isolated: boolean;
  /**
   * The tool-call-id of the parent's `delegate_task` invocation that
   * spawned this task. Used by the parent-resume path to identify the
   * right `dynamic-tool` part (matched on `toolCallId`) and flip its
   * state to `output-available` when all children are terminal.
   */
  readonly toolCallId: string;
}

export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface Task {
  readonly id: TaskId;
  readonly parentSessionId: SessionId;
  readonly childSessionId: SessionId | null;
  readonly brief: TaskBrief;
  readonly status: TaskStatus;
  readonly artifactPath: string | null;
  readonly oneLineNote: string | null;
  readonly attemptCount: number;
  readonly createdAt: Date;
  readonly endedAt: Date | null;
}

export interface CreateTaskInput {
  readonly parentSessionId: SessionId;
  readonly brief: TaskBrief;
  /** When set, the task row is created with `child_session_id` already wired. */
  readonly childSessionId?: SessionId;
}

export interface EventRow {
  readonly id: string;
  readonly sessionId: SessionId;
  readonly sequence: EventSequence;
  readonly event: AgentEvent;
  readonly createdAt: Date;
}

export interface AppendEventInput {
  readonly sessionId: SessionId;
  readonly event: AgentEvent;
}

export interface MemoryEntry {
  readonly id: MemoryEntryId;
  readonly orgId: OrgId;
  readonly userId: UserId | null;
  readonly content: string;
  readonly charCount: number;
  readonly source: 'admin' | 'promoted_draft' | 'user';
  readonly hitCount: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface AppendMemoryInput {
  readonly orgId: OrgId;
  readonly userId: UserId | null;
  readonly content: string;
  readonly source: MemoryEntry['source'];
  /**
   * The actor who performed the write. Only persisted for ORG-scope
   * entries (`userId === null`) — for user entries the userId IS the
   * author. When set on a user-scope write the value is ignored.
   */
  readonly createdBy?: UserId;
}

export interface MemoryDraft {
  readonly id: MemoryDraftId;
  readonly orgId: OrgId;
  readonly draftKind: 'memory' | 'skill';
  readonly proposedContent: string;
  readonly sourceSessionId: SessionId | null;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly createdAt: Date;
}

export interface AppendMemoryDraftInput {
  readonly orgId: OrgId;
  readonly draftKind: 'memory' | 'skill';
  readonly proposedContent: string;
  readonly sourceSessionId: SessionId | null;
}

export interface Workspace {
  readonly id: WorkspaceId;
  readonly orgId: OrgId;
  readonly sandboxKind: string;
  readonly sandboxRef: string;
  readonly baseSnapshot: string | null;
  readonly status: 'warming' | 'ready' | 'degraded' | 'destroyed';
  readonly lastUsedAt: Date;
  readonly createdAt: Date;
}

export interface UpsertWorkspaceInput {
  readonly orgId: OrgId;
  readonly sandboxKind: string;
  readonly sandboxRef: string;
  readonly baseSnapshot?: string;
  readonly status: Workspace['status'];
}

export interface WorkingCopy {
  readonly id: WorkingCopyId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly sandboxRef: string;
  readonly branchName: string;
  readonly status: 'active' | 'paused' | 'destroyed';
  readonly createdAt: Date;
  readonly destroyedAt: Date | null;
}

export interface CreateWorkingCopyInput {
  readonly id?: WorkingCopyId;
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly sandboxRef: string;
  readonly branchName: string;
}

export interface Schedule {
  readonly id: ScheduleId;
  readonly orgId: OrgId;
  readonly serviceAccountId: string;
  readonly cronExpr: string;
  readonly promptTemplate: string;
  readonly active: boolean;
  readonly failCount: number;
  readonly maxFailBeforePause: number;
  readonly pausedAt: Date | null;
  readonly nextRunAt: Date | null;
}

export interface CreateScheduleInput {
  readonly orgId: OrgId;
  readonly serviceAccountId: string;
  readonly cronExpr: string;
  readonly promptTemplate: string;
  readonly outputDestination: unknown;
  readonly createdBy: UserId;
}

export interface ListOpts {
  readonly limit?: number;
  readonly cursor?: string;
}

/**
 * Org-level secret. Opaque to the harness — values are env-var-shaped strings
 * the agent receives in its sandbox container (e.g. `GH_TOKEN`,
 * `GIT_AUTHOR_EMAIL`, internal-API keys). The platform never inspects what
 * a secret is for. Encrypted at rest with AES-256-GCM.
 *
 * `name` validation lives at the API boundary in Zod
 * (`/^[A-Z][A-Z0-9_]{0,63}$/`); the storage methods reject invalid names
 * with `invariant_violation` as a defense-in-depth check.
 */
export interface SetOrgSecretInput {
  readonly orgId: OrgId;
  readonly name: string;
  readonly value: string;
  readonly createdBy: UserId;
}

export interface Storage {
  createSession(input: CreateSessionInput): Promise<Result<Session, StorageError>>;
  getSession(id: SessionId): Promise<Result<Session, StorageError>>;
  listSessionsForUser(userId: UserId, opts: ListOpts): Promise<Result<readonly Session[], StorageError>>;
  updateSessionState(id: SessionId, state: SessionState): Promise<Result<void, StorageError>>;
  setSessionIterations(id: SessionId, used: number): Promise<Result<void, StorageError>>;
  setSessionWorkspace(
    id: SessionId,
    workspaceId: WorkspaceId,
    workingCopyId: WorkingCopyId,
  ): Promise<Result<void, StorageError>>;
  setHeartbeat(id: SessionId, at: Date): Promise<Result<void, StorageError>>;
  reapStaleSessions(thresholdMs: number): Promise<Result<readonly SessionId[], StorageError>>;

  appendMessage(input: AppendMessageInput): Promise<Result<Message, StorageError>>;
  updateMessageParts(messageId: MessageId, parts: readonly UIMessagePart[]): Promise<Result<void, StorageError>>;
  getMessages(sessionId: SessionId, opts?: ListOpts): Promise<Result<readonly Message[], StorageError>>;

  createTask(input: CreateTaskInput): Promise<Result<Task, StorageError>>;
  getTask(id: TaskId): Promise<Result<Task, StorageError>>;
  listChildTasks(parentSessionId: SessionId): Promise<Result<readonly Task[], StorageError>>;
  findTaskByChildSession(childSessionId: SessionId): Promise<Result<Task | null, StorageError>>;
  updateTaskStatus(id: TaskId, status: TaskStatus): Promise<Result<void, StorageError>>;
  completeTask(
    id: TaskId,
    outcome: {
      readonly status: 'completed' | 'failed' | 'cancelled';
      readonly artifactPath: string | null;
      readonly oneLineNote: string | null;
    },
  ): Promise<Result<void, StorageError>>;

  appendEvent(input: AppendEventInput): Promise<Result<EventRow, StorageError>>;
  getEvents(sessionId: SessionId, after?: EventSequence): Promise<Result<readonly EventRow[], StorageError>>;
  subscribeEvents(sessionId: SessionId, after?: EventSequence): AsyncIterable<EventRow>;

  createSchedule(input: CreateScheduleInput): Promise<Result<Schedule, StorageError>>;
  getSchedule(id: ScheduleId): Promise<Result<Schedule, StorageError>>;
  listDueSchedules(at: Date): Promise<Result<readonly Schedule[], StorageError>>;
  markScheduleFired(id: ScheduleId, nextRunAt: Date): Promise<Result<void, StorageError>>;
  pauseSchedule(id: ScheduleId, reason: string): Promise<Result<void, StorageError>>;

  upsertWorkspace(input: UpsertWorkspaceInput): Promise<Result<Workspace, StorageError>>;
  getWorkspace(orgId: OrgId, sandboxKind: string): Promise<Result<Workspace | null, StorageError>>;
  createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<WorkingCopy, StorageError>>;
  destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, StorageError>>;

  listOrgMemory(orgId: OrgId): Promise<Result<readonly MemoryEntry[], StorageError>>;
  listUserMemory(orgId: OrgId, userId: UserId): Promise<Result<readonly MemoryEntry[], StorageError>>;
  appendMemory(input: AppendMemoryInput): Promise<Result<MemoryEntry, StorageError>>;
  removeMemory(id: MemoryEntryId): Promise<Result<void, StorageError>>;
  appendMemoryDraft(input: AppendMemoryDraftInput): Promise<Result<MemoryDraft, StorageError>>;
  listMemoryDrafts(orgId: OrgId): Promise<Result<readonly MemoryDraft[], StorageError>>;
  promoteMemoryDraft(id: MemoryDraftId): Promise<Result<MemoryEntry, StorageError>>;

  setOrgSecret(input: SetOrgSecretInput): Promise<Result<void, StorageError>>;
  getOrgSecrets(orgId: OrgId): Promise<Result<Readonly<Record<string, string>>, StorageError>>;
  listOrgSecretNames(orgId: OrgId): Promise<Result<readonly string[], StorageError>>;
  removeOrgSecret(orgId: OrgId, name: string): Promise<Result<void, StorageError>>;

  /**
   * Increment `hit_count` by 1 for each memory entry id present. Ids that
   * don't match any row are silently skipped (memory eviction is the
   * primary writer that races with hit-tracking; a missed bump on a
   * just-evicted entry is fine). The implementation must split between
   * `user_memory_entries` and `org_memory_entries` since ids are unique
   * across both tables.
   */
  incrementMemoryHits(ids: readonly MemoryEntryId[]): Promise<Result<void, StorageError>>;

  /**
   * Sandbox lifecycle state machine (#50). Updates the session's
   * workspace_state. When transitioning into `archived` (or back out of
   * it), pass the vendor-side archive handle so it round-trips. Pass
   * `null` for `archiveRef` to clear it (e.g. when restoring or fresh-
   * provisioning).
   *
   * Optionally wires `workingCopyId` at the same time so the
   * "lazy provision attaches a fresh WC" path is one storage call
   * instead of two (avoiding a brief window where state='active' but
   * working_copy_id=NULL).
   */
  setWorkspaceState(
    id: SessionId,
    state: WorkspaceState,
    archiveRef?: string | null,
    workingCopyId?: WorkingCopyId | null,
  ): Promise<Result<void, StorageError>>;

  /** Bump `last_activity_at` to `now()`. Called on user messages + turn boundaries. */
  touchActivity(id: SessionId): Promise<Result<void, StorageError>>;

  /**
   * Lifecycle-janitor query: every session whose workspace_state is the
   * given value AND whose last_activity_at is older than `olderThan`.
   * The partial index `idx_agent_sessions_workspace_state_activity`
   * keeps this fast even on large agent_sessions tables.
   */
  listSessionsByWorkspaceState(
    state: WorkspaceState,
    olderThan?: Date,
  ): Promise<Result<readonly Session[], StorageError>>;

  /**
   * Map a chat-platform thread (Slack thread_ts, Teams reply chain id,
   * Discord thread id, etc.) to an agent session. Idempotent — calling
   * twice with the same `(platform, threadId)` overwrites the prior
   * mapping (a thread can be reused across sessions if the prior one
   * ended). Used by `apps/chat-bot` (#32) to route inbound replies into
   * the right run and render outbound events back into the right thread.
   */
  mapThread(input: {
    readonly platform: 'slack' | 'teams' | 'discord';
    readonly threadId: string;
    readonly sessionId: SessionId;
  }): Promise<Result<void, StorageError>>;
  /**
   * Resolve a thread back to its session. Returns `not_found` when the
   * thread isn't mapped — caller treats that as "this is a fresh thread,
   * spin a new session".
   */
  getSessionForThread(
    platform: 'slack' | 'teams' | 'discord',
    threadId: string,
  ): Promise<Result<SessionId, StorageError>>;

  transaction<T>(fn: (tx: Storage) => Promise<Result<T, StorageError>>): Promise<Result<T, StorageError>>;

  // Lifecycle: release any held resources (DB pool, etc.). Idempotent.
  close(): Promise<void>;
}
