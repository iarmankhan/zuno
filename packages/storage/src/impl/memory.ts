import { ok, err, type Result } from 'neverthrow';
import {
  eventSequence as eventSequenceBrand,
  memoryDraftId as memoryDraftIdBrand,
  memoryEntryId as memoryEntryIdBrand,
  messageId as messageIdBrand,
  newId,
  sessionId as sessionIdBrand,
  taskId as taskIdBrand,
  workingCopyId as workingCopyIdBrand,
  workspaceId as workspaceIdBrand,
  type EventSequence,
  type MemoryDraftId,
  type MemoryEntryId,
  type MessageId,
  type OrgId,
  type ScheduleId,
  type SessionId,
  type TaskId,
  type UserId,
  type WorkingCopyId,
  type WorkspaceId,
} from '@zuno-ai/shared';
import type {
  AppendEventInput,
  AppendMemoryDraftInput,
  AppendMemoryInput,
  AppendMessageInput,
  Attachment,
  CreateScheduleInput,
  CreateSessionInput,
  CreateTaskInput,
  CreateWorkingCopyInput,
  EventRow,
  ListOpts,
  MemoryDraft,
  MemoryEntry,
  Message,
  Schedule,
  Session,
  SessionState,
  SetOrgSecretInput,
  Storage,
  StorageError,
  Task,
  TaskStatus,
  UIMessagePart,
  UpsertWorkspaceInput,
  Workspace,
  WorkingCopy,
  WorkspaceState,
} from '../interface/index.js';
import {
  CryptoConfigError,
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
} from './secrets-crypto.js';
import { parseUIMessageParts, parseAttachments } from './mappers.js';
import { validateAgentEvent } from './event-mapper.js';

export interface MemoryStorageConfig {
  /**
   * 32-byte AES-256-GCM key as a hex string (64 chars). Required when
   * org_secrets methods are exercised; storage methods that touch
   * encrypted data return `unavailable` when no key is configured.
   */
  readonly secretEncryptionKey?: string;
}

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function validateSecretName(
  name: string,
): { kind: 'invariant_violation'; reason: string } | null {
  if (!SECRET_NAME_RE.test(name)) {
    return {
      kind: 'invariant_violation',
      reason: `secret name "${name}" must match ${String(SECRET_NAME_RE)} (POSIX env-var-shaped: uppercase, leading letter, ≤64 chars)`,
    };
  }
  return null;
}

interface MutableSession {
  id: SessionId;
  orgId: OrgId;
  actor: Session['actor'];
  parentSessionId: SessionId | null;
  workspaceId: WorkspaceId | null;
  workingCopyId: WorkingCopyId | null;
  state: SessionState;
  iterationBudget: number;
  iterationsUsed: number;
  tokenBudgetUsd: number | null;
  heartbeatAt: Date | null;
  startedAt: Date;
  endedAt: Date | null;
  endReason: string | null;
  workspaceState: WorkspaceState;
  lastActivityAt: Date;
  archiveRef: string | null;
}

interface MutableMessage {
  id: MessageId;
  sessionId: SessionId;
  role: Message['role'];
  parts: readonly UIMessagePart[];
  attachments: readonly Attachment[] | null;
  tokenCountIn: number | null;
  tokenCountOut: number | null;
  createdAt: Date;
  updatedAt: Date;
}

interface MutableTask {
  id: TaskId;
  parentSessionId: SessionId;
  childSessionId: SessionId | null;
  brief: Task['brief'];
  status: TaskStatus;
  artifactPath: string | null;
  oneLineNote: string | null;
  attemptCount: number;
  createdAt: Date;
  endedAt: Date | null;
}

interface MutableWorkspace {
  id: WorkspaceId;
  orgId: OrgId;
  sandboxKind: string;
  sandboxRef: string;
  baseSnapshot: string | null;
  status: Workspace['status'];
  lastUsedAt: Date;
  createdAt: Date;
  deletedAt: Date | null;
}

interface MutableWorkingCopy {
  id: WorkingCopyId;
  workspaceId: WorkspaceId;
  sessionId: SessionId;
  sandboxRef: string;
  branchName: string;
  status: WorkingCopy['status'];
  createdAt: Date;
  destroyedAt: Date | null;
}

interface MutableMemoryEntry {
  id: MemoryEntryId;
  orgId: OrgId;
  userId: UserId | null;
  content: string;
  charCount: number;
  source: MemoryEntry['source'];
  hitCount: number;
  createdAt: Date;
  updatedAt: Date;
}

interface MutableMemoryDraft {
  id: MemoryDraftId;
  orgId: OrgId;
  draftKind: 'memory' | 'skill';
  proposedContent: string;
  sourceSessionId: SessionId | null;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: Date;
  promotedToId: MemoryEntryId | null;
}

interface EncryptedSecret {
  orgId: OrgId;
  name: string;
  valueEncrypted: Buffer;
  createdBy: UserId;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

function cloneSession(s: MutableSession): Session {
  return {
    id: s.id,
    orgId: s.orgId,
    actor: s.actor,
    parentSessionId: s.parentSessionId,
    workspaceId: s.workspaceId,
    workingCopyId: s.workingCopyId,
    state: s.state,
    iterationBudget: s.iterationBudget,
    iterationsUsed: s.iterationsUsed,
    tokenBudgetUsd: s.tokenBudgetUsd,
    heartbeatAt: s.heartbeatAt,
    startedAt: s.startedAt,
    endedAt: s.endedAt,
    endReason: s.endReason,
    workspaceState: s.workspaceState,
    lastActivityAt: s.lastActivityAt,
    archiveRef: s.archiveRef,
  };
}

function cloneMessage(m: MutableMessage): Message {
  return {
    id: m.id,
    role: m.role,
    parts: [...m.parts],
  };
}

function cloneTask(t: MutableTask): Task {
  return {
    id: t.id,
    parentSessionId: t.parentSessionId,
    childSessionId: t.childSessionId,
    brief: t.brief,
    status: t.status,
    artifactPath: t.artifactPath,
    oneLineNote: t.oneLineNote,
    attemptCount: t.attemptCount,
    createdAt: t.createdAt,
    endedAt: t.endedAt,
  };
}

function cloneWorkspace(w: MutableWorkspace): Workspace {
  return {
    id: w.id,
    orgId: w.orgId,
    sandboxKind: w.sandboxKind,
    sandboxRef: w.sandboxRef,
    baseSnapshot: w.baseSnapshot,
    status: w.status,
    lastUsedAt: w.lastUsedAt,
    createdAt: w.createdAt,
  };
}

function cloneWorkingCopy(c: MutableWorkingCopy): WorkingCopy {
  return {
    id: c.id,
    workspaceId: c.workspaceId,
    sessionId: c.sessionId,
    sandboxRef: c.sandboxRef,
    branchName: c.branchName,
    status: c.status,
    createdAt: c.createdAt,
    destroyedAt: c.destroyedAt,
  };
}

function cloneMemoryEntry(e: MutableMemoryEntry): MemoryEntry {
  return {
    id: e.id,
    orgId: e.orgId,
    userId: e.userId,
    content: e.content,
    charCount: e.charCount,
    source: e.source,
    hitCount: e.hitCount,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
  };
}

function cloneMemoryDraft(d: MutableMemoryDraft): MemoryDraft {
  return {
    id: d.id,
    orgId: d.orgId,
    draftKind: d.draftKind,
    proposedContent: d.proposedContent,
    sourceSessionId: d.sourceSessionId,
    status: d.status,
    createdAt: d.createdAt,
  };
}

/**
 * In-process Storage implementation backed by plain Maps. Intended for
 * `createZuno()` hello-world / dev / test use where booting Postgres is
 * overkill. State lives in the host process for the life of the
 * `Storage` instance and disappears when it's garbage collected — no
 * persistence, no concurrent-process safety. For production, swap to
 * `createPostgresStorage`.
 *
 * Transaction semantics are pass-through: `transaction(fn)` calls `fn`
 * with the same Storage, no rollback on error. Single-threaded JS
 * gives us serializability for free, but a mid-callback throw leaves
 * partially-applied state. The conformance suite's tx test is the only
 * code path that depends on rollback; the agent loop doesn't.
 */
export function createMemoryStorage(config: MemoryStorageConfig = {}): Storage {
  const encryptionKey =
    config.secretEncryptionKey !== undefined
      ? parseEncryptionKey(config.secretEncryptionKey)
      : null;

  const sessions = new Map<SessionId, MutableSession>();
  const messages = new Map<MessageId, MutableMessage>();
  const messagesBySession = new Map<SessionId, MessageId[]>();
  const tasks = new Map<TaskId, MutableTask>();
  const events = new Map<SessionId, EventRow[]>();
  const eventSubscribers = new Map<SessionId, Set<() => void>>();
  const workspaces = new Map<WorkspaceId, MutableWorkspace>();
  const workingCopies = new Map<WorkingCopyId, MutableWorkingCopy>();
  const orgMemoryEntries = new Map<MemoryEntryId, MutableMemoryEntry>();
  const userMemoryEntries = new Map<MemoryEntryId, MutableMemoryEntry>();
  const memoryDrafts = new Map<MemoryDraftId, MutableMemoryDraft>();
  const orgSecrets = new Map<string, EncryptedSecret>();
  const threadMap = new Map<string, SessionId>();

  function notifyEventSubscribers(sid: SessionId): void {
    const subs = eventSubscribers.get(sid);
    if (subs === undefined) return;
    for (const wake of subs) wake();
  }

  function nextEventSequence(sid: SessionId): number {
    const arr = events.get(sid);
    if (arr === undefined || arr.length === 0) return 1;
    const last = arr[arr.length - 1];
    if (last === undefined) return 1;
    return Number(last.sequence) + 1;
  }

  const storage: Storage = {
    async createSession(input: CreateSessionInput): Promise<Result<Session, StorageError>> {
      const id = sessionIdBrand(newId());
      const session: MutableSession = {
        id,
        orgId: input.orgId,
        actor: input.actor,
        parentSessionId: input.parentSessionId ?? null,
        workspaceId: input.workspaceId ?? null,
        workingCopyId: null,
        state: { kind: 'pending' },
        iterationBudget: input.iterationBudget ?? 1000,
        iterationsUsed: 0,
        tokenBudgetUsd: input.tokenBudgetUsd ?? null,
        heartbeatAt: null,
        startedAt: new Date(),
        endedAt: null,
        endReason: null,
        workspaceState: 'none',
        lastActivityAt: new Date(),
        archiveRef: null,
      };
      sessions.set(id, session);
      return ok(cloneSession(session));
    },

    async getSession(id: SessionId): Promise<Result<Session, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      return ok(cloneSession(s));
    },

    async listSessionsForUser(
      uid: UserId,
      opts: ListOpts,
    ): Promise<Result<readonly Session[], StorageError>> {
      const limit = opts.limit ?? 50;
      const out: Session[] = [];
      for (const s of sessions.values()) {
        if (s.actor.kind === 'user' && s.actor.userId === uid) {
          out.push(cloneSession(s));
        }
      }
      out.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
      return ok(out.slice(0, limit));
    },

    async updateSessionState(
      id: SessionId,
      state: SessionState,
    ): Promise<Result<void, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.state = state;
      if (state.kind === 'completed' || state.kind === 'failed') {
        s.endedAt = new Date();
        s.endReason = state.kind === 'failed' ? state.reason : null;
      }
      return ok(undefined);
    },

    async setSessionIterations(
      id: SessionId,
      used: number,
    ): Promise<Result<void, StorageError>> {
      if (!Number.isInteger(used) || used < 0) {
        return err({
          kind: 'invariant_violation',
          reason: `iterationsUsed must be a non-negative integer, got ${String(used)}`,
        });
      }
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.iterationsUsed = used;
      return ok(undefined);
    },

    async setSessionWorkspace(
      id: SessionId,
      wsId: WorkspaceId,
      wcId: WorkingCopyId,
    ): Promise<Result<void, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.workspaceId = wsId;
      s.workingCopyId = wcId;
      return ok(undefined);
    },

    async setHeartbeat(id: SessionId, at: Date): Promise<Result<void, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.heartbeatAt = at;
      return ok(undefined);
    },

    async reapStaleSessions(thresholdMs: number): Promise<Result<readonly SessionId[], StorageError>> {
      const now = Date.now();
      const reaped: SessionId[] = [];
      for (const s of sessions.values()) {
        if (s.state.kind !== 'running') continue;
        const isStale =
          s.heartbeatAt === null || s.heartbeatAt.getTime() < now - thresholdMs;
        if (!isStale) continue;
        s.state = { kind: 'worker_lost', lastHeartbeatAt: s.heartbeatAt };
        reaped.push(s.id);
      }
      return ok(reaped);
    },

    async setWorkspaceState(
      id: SessionId,
      state: WorkspaceState,
      archiveRef?: string | null,
      wcId?: WorkingCopyId | null,
    ): Promise<Result<void, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.workspaceState = state;
      if (archiveRef !== undefined) s.archiveRef = archiveRef;
      if (wcId !== undefined) s.workingCopyId = wcId;
      return ok(undefined);
    },

    async touchActivity(id: SessionId): Promise<Result<void, StorageError>> {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      s.lastActivityAt = new Date();
      return ok(undefined);
    },

    async listSessionsByWorkspaceState(
      state: WorkspaceState,
      olderThan?: Date,
    ): Promise<Result<readonly Session[], StorageError>> {
      const out: Session[] = [];
      for (const s of sessions.values()) {
        if (s.workspaceState !== state) continue;
        if (olderThan !== undefined && s.lastActivityAt >= olderThan) continue;
        out.push(cloneSession(s));
      }
      out.sort((a, b) => a.lastActivityAt.getTime() - b.lastActivityAt.getTime());
      return ok(out);
    },

    async appendMessage(input: AppendMessageInput): Promise<Result<Message, StorageError>> {
      try {
        parseUIMessageParts(input.parts);
        if (input.attachments !== undefined) parseAttachments(input.attachments);
      } catch (e) {
        return err({
          kind: 'invariant_violation',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
      const id = messageIdBrand(newId());
      const now = new Date();
      const m: MutableMessage = {
        id,
        sessionId: input.sessionId,
        role: input.role,
        parts: [...input.parts],
        attachments: input.attachments !== undefined ? [...input.attachments] : null,
        tokenCountIn: input.tokenCountIn ?? null,
        tokenCountOut: input.tokenCountOut ?? null,
        createdAt: now,
        updatedAt: now,
      };
      messages.set(id, m);
      const list = messagesBySession.get(input.sessionId);
      if (list === undefined) messagesBySession.set(input.sessionId, [id]);
      else list.push(id);
      return ok(cloneMessage(m));
    },

    async updateMessageParts(
      id: MessageId,
      parts: readonly UIMessagePart[],
    ): Promise<Result<void, StorageError>> {
      try {
        parseUIMessageParts(parts);
      } catch (e) {
        return err({
          kind: 'invariant_violation',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
      const m = messages.get(id);
      if (m === undefined) return err({ kind: 'not_found', resource: 'message', id });
      m.parts = [...parts];
      m.updatedAt = new Date();
      return ok(undefined);
    },

    async getMessages(
      sid: SessionId,
      opts?: ListOpts,
    ): Promise<Result<readonly Message[], StorageError>> {
      const limit = opts?.limit ?? 1000;
      const ids = messagesBySession.get(sid) ?? [];
      const out: Message[] = [];
      for (const id of ids) {
        const m = messages.get(id);
        if (m !== undefined) out.push(cloneMessage(m));
      }
      // ids already in insertion (== created_at ASC) order
      return ok(out.slice(0, limit));
    },

    async createTask(input: CreateTaskInput): Promise<Result<Task, StorageError>> {
      const id = taskIdBrand(newId());
      const t: MutableTask = {
        id,
        parentSessionId: input.parentSessionId,
        childSessionId: input.childSessionId ?? null,
        brief: input.brief,
        status: 'pending',
        artifactPath: null,
        oneLineNote: null,
        attemptCount: 0,
        createdAt: new Date(),
        endedAt: null,
      };
      tasks.set(id, t);
      return ok(cloneTask(t));
    },

    async getTask(id: TaskId): Promise<Result<Task, StorageError>> {
      const t = tasks.get(id);
      if (t === undefined) return err({ kind: 'not_found', resource: 'task', id });
      return ok(cloneTask(t));
    },

    async listChildTasks(parentSid: SessionId): Promise<Result<readonly Task[], StorageError>> {
      const out: Task[] = [];
      for (const t of tasks.values()) {
        if (t.parentSessionId === parentSid) out.push(cloneTask(t));
      }
      out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
      return ok(out);
    },

    async findTaskByChildSession(
      childSid: SessionId,
    ): Promise<Result<Task | null, StorageError>> {
      for (const t of tasks.values()) {
        if (t.childSessionId === childSid) return ok(cloneTask(t));
      }
      return ok(null);
    },

    async updateTaskStatus(id: TaskId, status: TaskStatus): Promise<Result<void, StorageError>> {
      const t = tasks.get(id);
      if (t === undefined) return err({ kind: 'not_found', resource: 'task', id });
      t.status = status;
      const isTerminal = status === 'completed' || status === 'failed' || status === 'cancelled';
      if (isTerminal && t.endedAt === null) t.endedAt = new Date();
      return ok(undefined);
    },

    async completeTask(
      id: TaskId,
      outcome: {
        readonly status: 'completed' | 'failed' | 'cancelled';
        readonly artifactPath: string | null;
        readonly oneLineNote: string | null;
      },
    ): Promise<Result<void, StorageError>> {
      const t = tasks.get(id);
      if (t === undefined) return err({ kind: 'not_found', resource: 'task', id });
      t.status = outcome.status;
      t.artifactPath = outcome.artifactPath;
      t.oneLineNote = outcome.oneLineNote;
      t.endedAt = new Date();
      return ok(undefined);
    },

    async appendEvent(input: AppendEventInput): Promise<Result<EventRow, StorageError>> {
      try {
        validateAgentEvent(input.event);
      } catch (e) {
        return err({
          kind: 'invariant_violation',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
      const sequence = eventSequenceBrand(nextEventSequence(input.sessionId));
      const row: EventRow = {
        id: newId(),
        sessionId: input.sessionId,
        sequence,
        event: input.event,
        createdAt: new Date(),
      };
      const arr = events.get(input.sessionId);
      if (arr === undefined) events.set(input.sessionId, [row]);
      else arr.push(row);
      notifyEventSubscribers(input.sessionId);
      return ok(row);
    },

    async getEvents(
      sid: SessionId,
      after?: EventSequence,
    ): Promise<Result<readonly EventRow[], StorageError>> {
      const afterSeq = after !== undefined ? Number(after) : 0;
      const arr = events.get(sid) ?? [];
      return ok(arr.filter((r) => Number(r.sequence) > afterSeq));
    },

    subscribeEvents(sid: SessionId, after?: EventSequence): AsyncIterable<EventRow> {
      let lastSeq = after !== undefined ? Number(after) : 0;
      const ac = new AbortController();
      // Wrap the .aborted read in a function so TS doesn't narrow it to a
      // constant `false` after the while-loop check.
      const isAborted = (): boolean => ac.signal.aborted;
      const subscribers = (() => {
        const existing = eventSubscribers.get(sid);
        if (existing !== undefined) return existing;
        const fresh = new Set<() => void>();
        eventSubscribers.set(sid, fresh);
        return fresh;
      })();

      async function* iterate(): AsyncIterable<EventRow> {
        while (!isAborted()) {
          const arr = events.get(sid) ?? [];
          for (const row of arr) {
            if (isAborted()) return;
            if (Number(row.sequence) <= lastSeq) continue;
            lastSeq = Number(row.sequence);
            yield row;
          }
          if (isAborted()) return;
          await new Promise<void>((resolve) => {
            const wake = (): void => {
              subscribers.delete(wake);
              resolve();
            };
            subscribers.add(wake);
            ac.signal.addEventListener(
              'abort',
              () => {
                subscribers.delete(wake);
                resolve();
              },
              { once: true },
            );
          });
        }
      }

      const inner = iterate()[Symbol.asyncIterator]();
      return {
        [Symbol.asyncIterator]() {
          return {
            async next() {
              return inner.next();
            },
            async return(value?: unknown) {
              ac.abort();
              if (inner.return !== undefined) await inner.return(value);
              return { value: undefined, done: true as const };
            },
          };
        },
      };
    },

    async createSchedule(_input: CreateScheduleInput): Promise<Result<Schedule, StorageError>> {
      return err({ kind: 'unavailable', reason: 'schedules not implemented in memory storage' });
    },
    async getSchedule(id: ScheduleId): Promise<Result<Schedule, StorageError>> {
      return err({ kind: 'not_found', resource: 'schedule', id });
    },
    async listDueSchedules(_at: Date): Promise<Result<readonly Schedule[], StorageError>> {
      return ok([]);
    },
    async markScheduleFired(
      id: ScheduleId,
      _nextRunAt: Date,
    ): Promise<Result<void, StorageError>> {
      return err({ kind: 'not_found', resource: 'schedule', id });
    },
    async pauseSchedule(id: ScheduleId, _reason: string): Promise<Result<void, StorageError>> {
      return err({ kind: 'not_found', resource: 'schedule', id });
    },

    async upsertWorkspace(input: UpsertWorkspaceInput): Promise<Result<Workspace, StorageError>> {
      // Key: (orgId, sandboxKind) with deleted_at IS NULL.
      let existing: MutableWorkspace | undefined;
      for (const w of workspaces.values()) {
        if (
          w.orgId === input.orgId &&
          w.sandboxKind === input.sandboxKind &&
          w.deletedAt === null
        ) {
          existing = w;
          break;
        }
      }
      if (existing !== undefined) {
        existing.sandboxRef = input.sandboxRef;
        existing.baseSnapshot = input.baseSnapshot ?? null;
        existing.status = input.status;
        existing.lastUsedAt = new Date();
        return ok(cloneWorkspace(existing));
      }
      const id = workspaceIdBrand(newId());
      const now = new Date();
      const w: MutableWorkspace = {
        id,
        orgId: input.orgId,
        sandboxKind: input.sandboxKind,
        sandboxRef: input.sandboxRef,
        baseSnapshot: input.baseSnapshot ?? null,
        status: input.status,
        lastUsedAt: now,
        createdAt: now,
        deletedAt: null,
      };
      workspaces.set(id, w);
      return ok(cloneWorkspace(w));
    },

    async getWorkspace(
      orgIdValue: OrgId,
      sandboxKind: string,
    ): Promise<Result<Workspace | null, StorageError>> {
      for (const w of workspaces.values()) {
        if (
          w.orgId === orgIdValue &&
          w.sandboxKind === sandboxKind &&
          w.deletedAt === null
        ) {
          return ok(cloneWorkspace(w));
        }
      }
      return ok(null);
    },

    async createWorkingCopy(
      input: CreateWorkingCopyInput,
    ): Promise<Result<WorkingCopy, StorageError>> {
      const id = input.id ?? workingCopyIdBrand(newId());
      const c: MutableWorkingCopy = {
        id,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        sandboxRef: input.sandboxRef,
        branchName: input.branchName,
        status: 'active',
        createdAt: new Date(),
        destroyedAt: null,
      };
      workingCopies.set(id, c);
      return ok(cloneWorkingCopy(c));
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, StorageError>> {
      const c = workingCopies.get(id);
      if (c === undefined) return err({ kind: 'not_found', resource: 'working_copy', id });
      c.status = 'destroyed';
      c.destroyedAt = new Date();
      return ok(undefined);
    },

    async listOrgMemory(orgIdValue: OrgId): Promise<Result<readonly MemoryEntry[], StorageError>> {
      const out: MemoryEntry[] = [];
      for (const e of orgMemoryEntries.values()) {
        if (e.orgId === orgIdValue) out.push(cloneMemoryEntry(e));
      }
      out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return ok(out);
    },

    async listUserMemory(
      orgIdValue: OrgId,
      uid: UserId,
    ): Promise<Result<readonly MemoryEntry[], StorageError>> {
      const out: MemoryEntry[] = [];
      for (const e of userMemoryEntries.values()) {
        if (e.orgId === orgIdValue && e.userId === uid) out.push(cloneMemoryEntry(e));
      }
      out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return ok(out);
    },

    async appendMemory(input: AppendMemoryInput): Promise<Result<MemoryEntry, StorageError>> {
      const charCount = input.content.length;
      const now = new Date();
      const id = memoryEntryIdBrand(newId());
      if (input.userId === null) {
        if (input.source !== 'admin' && input.source !== 'promoted_draft') {
          return err({
            kind: 'invariant_violation',
            reason: `org-memory entries require source 'admin' | 'promoted_draft', got '${input.source}'`,
          });
        }
        const e: MutableMemoryEntry = {
          id,
          orgId: input.orgId,
          userId: null,
          content: input.content,
          charCount,
          source: input.source,
          hitCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        orgMemoryEntries.set(id, e);
        return ok(cloneMemoryEntry(e));
      }
      if (input.source !== 'user') {
        return err({
          kind: 'invariant_violation',
          reason: `user-memory entries require source 'user', got '${input.source}'`,
        });
      }
      const e: MutableMemoryEntry = {
        id,
        orgId: input.orgId,
        userId: input.userId,
        content: input.content,
        charCount,
        source: 'user',
        hitCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      userMemoryEntries.set(id, e);
      return ok(cloneMemoryEntry(e));
    },

    async removeMemory(id: MemoryEntryId): Promise<Result<void, StorageError>> {
      if (userMemoryEntries.delete(id)) return ok(undefined);
      if (orgMemoryEntries.delete(id)) return ok(undefined);
      return err({ kind: 'not_found', resource: 'memory_entry', id });
    },

    async incrementMemoryHits(ids: readonly MemoryEntryId[]): Promise<Result<void, StorageError>> {
      for (const id of ids) {
        const u = userMemoryEntries.get(id);
        if (u !== undefined) {
          u.hitCount += 1;
          continue;
        }
        const o = orgMemoryEntries.get(id);
        if (o !== undefined) o.hitCount += 1;
      }
      return ok(undefined);
    },

    async appendMemoryDraft(
      input: AppendMemoryDraftInput,
    ): Promise<Result<MemoryDraft, StorageError>> {
      const id = memoryDraftIdBrand(newId());
      const d: MutableMemoryDraft = {
        id,
        orgId: input.orgId,
        draftKind: input.draftKind,
        proposedContent: input.proposedContent,
        sourceSessionId: input.sourceSessionId,
        status: 'pending',
        createdAt: new Date(),
        promotedToId: null,
      };
      memoryDrafts.set(id, d);
      return ok(cloneMemoryDraft(d));
    },

    async listMemoryDrafts(orgIdValue: OrgId): Promise<Result<readonly MemoryDraft[], StorageError>> {
      const out: MemoryDraft[] = [];
      for (const d of memoryDrafts.values()) {
        if (d.orgId === orgIdValue) out.push(cloneMemoryDraft(d));
      }
      out.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      return ok(out);
    },

    async promoteMemoryDraft(id: MemoryDraftId): Promise<Result<MemoryEntry, StorageError>> {
      const d = memoryDrafts.get(id);
      if (d === undefined || d.status !== 'pending') {
        return err({ kind: 'not_found', resource: 'memory_draft', id });
      }
      if (d.draftKind !== 'memory') {
        return err({
          kind: 'invariant_violation',
          reason: `promoteMemoryDraft only supports draftKind='memory', got '${d.draftKind}'`,
        });
      }
      const newEntryId = memoryEntryIdBrand(newId());
      const now = new Date();
      const entry: MutableMemoryEntry = {
        id: newEntryId,
        orgId: d.orgId,
        userId: null,
        content: d.proposedContent,
        charCount: d.proposedContent.length,
        source: 'promoted_draft',
        hitCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      orgMemoryEntries.set(newEntryId, entry);
      d.status = 'approved';
      d.promotedToId = newEntryId;
      return ok(cloneMemoryEntry(entry));
    },

    async setOrgSecret(input: SetOrgSecretInput): Promise<Result<void, StorageError>> {
      if (encryptionKey === null) {
        return err({
          kind: 'unavailable',
          reason: 'ZUNO_SECRET_ENCRYPTION_KEY not configured; secrets disabled',
        });
      }
      const v = validateSecretName(input.name);
      if (v !== null) return err(v);
      try {
        const valueEncrypted = encryptSecret(input.value, encryptionKey);
        const key = `${input.orgId}:${input.name}`;
        const existing = orgSecrets.get(key);
        const now = new Date();
        if (existing !== undefined) {
          existing.valueEncrypted = valueEncrypted;
          existing.updatedAt = now;
          existing.deletedAt = null;
        } else {
          orgSecrets.set(key, {
            orgId: input.orgId,
            name: input.name,
            valueEncrypted,
            createdBy: input.createdBy,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          });
        }
        return ok(undefined);
      } catch (e) {
        if (e instanceof CryptoConfigError) {
          return err({ kind: 'unavailable', reason: e.message });
        }
        return err({
          kind: 'unavailable',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    },

    async getOrgSecrets(
      orgIdValue: OrgId,
    ): Promise<Result<Readonly<Record<string, string>>, StorageError>> {
      if (encryptionKey === null) {
        return err({
          kind: 'unavailable',
          reason: 'ZUNO_SECRET_ENCRYPTION_KEY not configured; secrets disabled',
        });
      }
      const out: Record<string, string> = {};
      try {
        for (const s of orgSecrets.values()) {
          if (s.orgId !== orgIdValue || s.deletedAt !== null) continue;
          out[s.name] = decryptSecret(s.valueEncrypted, encryptionKey);
        }
        return ok(out);
      } catch (e) {
        if (e instanceof CryptoConfigError) {
          return err({ kind: 'unavailable', reason: e.message });
        }
        return err({
          kind: 'unavailable',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    },

    async listOrgSecretNames(orgIdValue: OrgId): Promise<Result<readonly string[], StorageError>> {
      const out: string[] = [];
      for (const s of orgSecrets.values()) {
        if (s.orgId !== orgIdValue || s.deletedAt !== null) continue;
        out.push(s.name);
      }
      out.sort();
      return ok(out);
    },

    async removeOrgSecret(orgIdValue: OrgId, name: string): Promise<Result<void, StorageError>> {
      const v = validateSecretName(name);
      if (v !== null) return err(v);
      const key = `${orgIdValue}:${name}`;
      const s = orgSecrets.get(key);
      if (s === undefined || s.deletedAt !== null) {
        return err({ kind: 'not_found', resource: 'org_secret', id: name });
      }
      s.deletedAt = new Date();
      return ok(undefined);
    },

    async mapThread(input: {
      readonly platform: 'slack' | 'teams' | 'discord';
      readonly threadId: string;
      readonly sessionId: SessionId;
    }): Promise<Result<void, StorageError>> {
      threadMap.set(`${input.platform}:${input.threadId}`, input.sessionId);
      return ok(undefined);
    },

    async getSessionForThread(
      platform: 'slack' | 'teams' | 'discord',
      threadId: string,
    ): Promise<Result<SessionId, StorageError>> {
      const sid = threadMap.get(`${platform}:${threadId}`);
      if (sid === undefined) {
        return err({
          kind: 'not_found',
          resource: 'chat_thread_session_map',
          id: `${platform}:${threadId}`,
        });
      }
      return ok(sid);
    },

    async transaction<T>(
      fn: (tx: Storage) => Promise<Result<T, StorageError>>,
    ): Promise<Result<T, StorageError>> {
      // Pass-through. Single-threaded JS gives serializability; a thrown
      // error in fn leaves partial mutations in place — acceptable for the
      // dev/hello-world use case in-memory storage targets.
      try {
        return await fn(storage);
      } catch (e) {
        return err({
          kind: 'unavailable',
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    },

    async close(): Promise<void> {
      // Wake any pending subscribers so consumers' for-await loops exit.
      for (const subs of eventSubscribers.values()) {
        for (const wake of subs) wake();
        subs.clear();
      }
    },
  };

  return storage;
}
