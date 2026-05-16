import { err, ok, type Result } from 'neverthrow';
import type { UIMessage } from 'ai';
import type {
  AppendEventInput,
  AppendMessageInput,
  CreateSessionInput,
  CreateWorkingCopyInput,
  EventRow,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  Workspace,
  WorkspaceState,
  WorkingCopy,
} from '@zuno-ai/storage/interface';
import {
  eventSequence,
  messageId,
  newId,
  sessionId,
  workingCopyId,
  workspaceId,
  type EventSequence,
  type OrgId,
  type SessionId,
  type UserId,
  type WorkingCopyId,
  type WorkspaceId,
} from '@zuno-ai/shared';

export function createMemoryStorage(): Storage {
  const sessions = new Map<string, Session>();
  const messages = new Map<string, Message[]>();
  const events = new Map<string, EventRow[]>();
  const workspaces = new Map<string, Workspace>();
  const workingCopies = new Map<string, WorkingCopy>();

  return {
    async createSession(input: CreateSessionInput) {
      const now = new Date();
      const id = sessionId(newId());
      const session: Session = {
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
        startedAt: now,
        endedAt: null,
        endReason: null,
        workspaceState: 'none',
        lastActivityAt: now,
        archiveRef: null,
      };
      sessions.set(String(id), session);
      return ok(session);
    },

    async getSession(id: SessionId) {
      const session = sessions.get(String(id));
      return session !== undefined
        ? ok(session)
        : err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
    },

    async listSessionsForUser(userIdValue: UserId, _opts: ListOpts) {
      return ok(
        [...sessions.values()].filter(
          (session) => session.actor.kind === 'user' && session.actor.userId === userIdValue,
        ),
      );
    },

    async updateSessionState(id: SessionId, state: SessionState) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), {
        ...existing,
        state,
        endedAt: state.kind === 'completed' || state.kind === 'failed' ? new Date() : existing.endedAt,
        endReason: state.kind === 'failed' ? state.reason : existing.endReason,
      });
      return ok(undefined);
    },

    async setSessionIterations(id: SessionId, used: number) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...existing, iterationsUsed: used });
      return ok(undefined);
    },

    async setSessionWorkspace(id: SessionId, workspaceIdValue: WorkspaceId, workingCopyIdValue: WorkingCopyId) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), {
        ...existing,
        workspaceId: workspaceIdValue,
        workingCopyId: workingCopyIdValue,
      });
      return ok(undefined);
    },

    async setHeartbeat(id: SessionId, at: Date) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...existing, heartbeatAt: at });
      return ok(undefined);
    },

    async reapStaleSessions() {
      return ok([]);
    },

    async appendMessage(input: AppendMessageInput) {
      const arr = messages.get(String(input.sessionId)) ?? [];
      const msg: UIMessage = {
        id: String(messageId(newId())),
        role: input.role,
        parts: [...input.parts],
      };
      arr.push(msg);
      messages.set(String(input.sessionId), arr);
      return ok(msg);
    },

    async updateMessageParts(messageIdValue, parts) {
      for (const arr of messages.values()) {
        const idx = arr.findIndex((msg) => msg.id === String(messageIdValue));
        if (idx !== -1) {
          arr[idx] = { ...arr[idx]!, parts: [...parts] };
          return ok(undefined);
        }
      }
      return err({ kind: 'not_found', resource: 'message', id: String(messageIdValue) });
    },

    async getMessages(sessionIdValue: SessionId) {
      return ok(messages.get(String(sessionIdValue)) ?? []);
    },

    createTask: async () => err(unavailable('createTask')),
    getTask: async () => err(unavailable('getTask')),
    listChildTasks: async () => ok([]),
    findTaskByChildSession: async () => ok(null),
    updateTaskStatus: async () => ok(undefined),
    completeTask: async () => ok(undefined),

    async appendEvent(input: AppendEventInput) {
      const arr = events.get(String(input.sessionId)) ?? [];
      const row: EventRow = {
        id: newId(),
        sessionId: input.sessionId,
        sequence: eventSequence(arr.length + 1),
        event: input.event,
        createdAt: new Date(),
      };
      arr.push(row);
      events.set(String(input.sessionId), arr);
      return ok(row);
    },

    async getEvents(sessionIdValue: SessionId, after?: EventSequence) {
      const arr = events.get(String(sessionIdValue)) ?? [];
      return ok(after === undefined ? arr : arr.filter((row) => row.sequence > after));
    },

    subscribeEvents(sessionIdValue: SessionId, after?: EventSequence): AsyncIterable<EventRow> {
      const arr = events.get(String(sessionIdValue)) ?? [];
      const rows = after === undefined ? arr : arr.filter((row) => row.sequence > after);
      return {
        [Symbol.asyncIterator]() {
          let index = 0;
          return {
            next: async () =>
              index < rows.length
                ? { value: rows[index++]!, done: false as const }
                : { value: undefined, done: true as const },
          };
        },
      };
    },

    createSchedule: async () => err(unavailable('createSchedule')),
    getSchedule: async () => err(unavailable('getSchedule')),
    listDueSchedules: async () => ok([]),
    markScheduleFired: async () => ok(undefined),
    pauseSchedule: async () => ok(undefined),

    async upsertWorkspace(input) {
      const id = workspaceId(newId());
      const workspace: Workspace = {
        id,
        orgId: input.orgId,
        sandboxKind: input.sandboxKind,
        sandboxRef: input.sandboxRef,
        baseSnapshot: input.baseSnapshot ?? null,
        status: input.status,
        lastUsedAt: new Date(),
        createdAt: new Date(),
      };
      workspaces.set(String(id), workspace);
      return ok(workspace);
    },

    async getWorkspace(orgIdValue: OrgId, sandboxKind: string) {
      for (const workspace of workspaces.values()) {
        if (workspace.orgId === orgIdValue && workspace.sandboxKind === sandboxKind) return ok(workspace);
      }
      return ok(null);
    },

    async createWorkingCopy(input: CreateWorkingCopyInput) {
      const id = input.id ?? (newId() as WorkingCopyId);
      const wc: WorkingCopy = {
        id,
        workspaceId: input.workspaceId,
        sessionId: input.sessionId,
        sandboxRef: input.sandboxRef,
        branchName: input.branchName,
        status: 'active',
        createdAt: new Date(),
        destroyedAt: null,
      };
      workingCopies.set(String(id), wc);
      return ok(wc);
    },

    async destroyWorkingCopy(id: WorkingCopyId) {
      workingCopies.delete(String(id));
      return ok(undefined);
    },

    listOrgMemory: async () => ok([]),
    listUserMemory: async () => ok([]),
    appendMemory: async () => err(unavailable('appendMemory')),
    removeMemory: async () => ok(undefined),
    appendMemoryDraft: async () => err(unavailable('appendMemoryDraft')),
    listMemoryDrafts: async () => ok([]),
    promoteMemoryDraft: async () => err(unavailable('promoteMemoryDraft')),
    setOrgSecret: async () => err(unavailable('setOrgSecret')),
    getOrgSecrets: async () => err(unavailable('getOrgSecrets')),
    listOrgSecretNames: async () => ok([]),
    removeOrgSecret: async () => ok(undefined),
    incrementMemoryHits: async () => ok(undefined),

    async setWorkspaceState(
      id: SessionId,
      state: WorkspaceState,
      archiveRef?: string | null,
      workingCopyIdValue?: WorkingCopyId | null,
    ) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), {
        ...existing,
        workspaceState: state,
        archiveRef: archiveRef !== undefined ? archiveRef : existing.archiveRef,
        workingCopyId: workingCopyIdValue !== undefined ? workingCopyIdValue : existing.workingCopyId,
      });
      return ok(undefined);
    },

    async touchActivity(id: SessionId) {
      const existing = sessions.get(String(id));
      if (existing === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...existing, lastActivityAt: new Date() });
      return ok(undefined);
    },

    async listSessionsByWorkspaceState(state: WorkspaceState) {
      return ok([...sessions.values()].filter((session) => session.workspaceState === state));
    },

    mapThread: async () => err(unavailable('mapThread')),
    getSessionForThread: async () => err(unavailable('getSessionForThread')),
    transaction: async (fn) => fn(this as unknown as Storage),
    close: async () => undefined,
  };
}

function unavailable(op: string): StorageError {
  return { kind: 'unavailable', reason: `${op} is unavailable in harbor memory storage` };
}
