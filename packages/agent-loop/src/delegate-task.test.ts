import { describe, expect, it } from 'vitest';
import { err, ok, type Result } from 'neverthrow';
import {
  eventSequence,
  newId,
  orgId,
  sessionId as brandSessionId,
  taskId as brandTaskId,
  userId,
  workingCopyId,
  type SessionId,
  type TaskId,
  type ToolContext,
  type UserId,
} from '@zuno/shared';
import type {
  AppendEventInput,
  AppendMessageInput,
  CreateSessionInput,
  CreateTaskInput,
  EventRow,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  Task,
  UIMessagePart,
} from '@zuno/storage/interface';
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_MAX_DEPTH,
  extractDelegatedTaskIds,
  makeDelegateTaskTool,
} from './delegate-task.js';

const ORG = orgId('00000000-0000-7000-8000-000000000001');
const USER = userId('00000000-0000-7000-8000-000000000002');

interface InMemoryStorage extends Storage {
  readonly sessions: Map<SessionId, Session>;
  readonly messages: Map<SessionId, Message[]>;
  readonly tasks: Map<TaskId, Task>;
}

function makeStorage(): InMemoryStorage {
  const sessions = new Map<SessionId, Session>();
  const messages = new Map<SessionId, Message[]>();
  const tasks = new Map<TaskId, Task>();
  function notImpl(name: string): () => Promise<never> {
    return () => Promise.reject(new Error(`${name} not implemented in test`));
  }

  const storage: InMemoryStorage = {
    sessions,
    messages,
    tasks,
    createSession: (input: CreateSessionInput): Promise<Result<Session, StorageError>> => {
      const id = brandSessionId(newId());
      const sess: Session = {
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
      sessions.set(id, sess);
      messages.set(id, []);
      return Promise.resolve(ok(sess));
    },
    getSession: async (id) => {
      const s = sessions.get(id);
      return s !== undefined
        ? ok(s)
        : err({ kind: 'not_found' as const, resource: 'agent_session', id });
    },
    listSessionsForUser: async (_u: UserId, _o: ListOpts) => ok([]),
    updateSessionState: async (id: SessionId, state: SessionState) => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found' as const, resource: 'agent_session', id });
      sessions.set(id, { ...s, state });
      return ok(undefined);
    },
    setSessionIterations: async () => ok(undefined),
    setSessionWorkspace: async () => ok(undefined),
    setHeartbeat: async () => ok(undefined),
    reapStaleSessions: async () => ok([]),
    appendMessage: async (input: AppendMessageInput): Promise<Result<Message, StorageError>> => {
      const id = newId();
      const msg: Message = {
        id,
        role: input.role,
        parts: [...input.parts],
        content: input.parts
          .filter((p): p is Extract<UIMessagePart, { type: 'text' }> => p.type === 'text')
          .map((p) => p.text)
          .join(''),
        createdAt: new Date(),
      };
      const arr = messages.get(input.sessionId) ?? [];
      arr.push(msg);
      messages.set(input.sessionId, arr);
      return ok(msg);
    },
    updateMessageParts: async () => ok(undefined),
    getMessages: async (sid) => ok(messages.get(sid) ?? []),
    createTask: async (input: CreateTaskInput): Promise<Result<Task, StorageError>> => {
      const id = brandTaskId(newId());
      const task: Task = {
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
      tasks.set(id, task);
      return ok(task);
    },
    getTask: async (id) => {
      const t = tasks.get(id);
      return t !== undefined
        ? ok(t)
        : err({ kind: 'not_found' as const, resource: 'task', id });
    },
    listChildTasks: async (parentSid) =>
      ok([...tasks.values()].filter((t) => t.parentSessionId === parentSid)),
    findTaskByChildSession: async (childSid) => {
      for (const t of tasks.values()) {
        if (t.childSessionId === childSid) return ok(t);
      }
      return ok(null);
    },
    updateTaskStatus: async (id, status) => {
      const t = tasks.get(id);
      if (t === undefined) return err({ kind: 'not_found' as const, resource: 'task', id });
      tasks.set(id, { ...t, status });
      return ok(undefined);
    },
    completeTask: async (id, outcome) => {
      const t = tasks.get(id);
      if (t === undefined) return err({ kind: 'not_found' as const, resource: 'task', id });
      tasks.set(id, {
        ...t,
        status: outcome.status,
        artifactPath: outcome.artifactPath,
        oneLineNote: outcome.oneLineNote,
        endedAt: new Date(),
      });
      return ok(undefined);
    },
    appendEvent: async (_input: AppendEventInput): Promise<Result<EventRow, StorageError>> =>
      ok({
        id: newId(),
        sessionId: _input.sessionId,
        sequence: eventSequence(1),
        event: _input.event,
        createdAt: new Date(),
      }),
    getEvents: async () => ok([]),
    subscribeEvents: () => ({
      [Symbol.asyncIterator]() {
        return { next: () => Promise.resolve({ value: undefined, done: true as const }) };
      },
    }),
    createSchedule: notImpl('createSchedule'),
    getSchedule: notImpl('getSchedule'),
    listDueSchedules: notImpl('listDueSchedules'),
    markScheduleFired: notImpl('markScheduleFired'),
    pauseSchedule: notImpl('pauseSchedule'),
    upsertWorkspace: notImpl('upsertWorkspace'),
    getWorkspace: notImpl('getWorkspace'),
    createWorkingCopy: notImpl('createWorkingCopy'),
    destroyWorkingCopy: notImpl('destroyWorkingCopy'),
    listOrgMemory: notImpl('listOrgMemory'),
    listUserMemory: notImpl('listUserMemory'),
    appendMemory: notImpl('appendMemory'),
    removeMemory: notImpl('removeMemory'),
    appendMemoryDraft: notImpl('appendMemoryDraft'),
    listMemoryDrafts: notImpl('listMemoryDrafts'),
    promoteMemoryDraft: notImpl('promoteMemoryDraft'),
    setOrgSecret: notImpl('setOrgSecret'),
    getOrgSecrets: notImpl('getOrgSecrets'),
    listOrgSecretNames: notImpl('listOrgSecretNames'),
    removeOrgSecret: notImpl('removeOrgSecret'),
    incrementMemoryHits: notImpl('incrementMemoryHits'),
    mapThread: notImpl('mapThread'),
    getSessionForThread: notImpl('getSessionForThread'),
    setWorkspaceState: notImpl('setWorkspaceState'),
    touchActivity: notImpl('touchActivity'),
    listSessionsByWorkspaceState: notImpl('listSessionsByWorkspaceState'),
    transaction: notImpl('transaction'),
    close: () => Promise.resolve(),
  };
  return storage;
}

async function seedParent(
  storage: InMemoryStorage,
  opts: { iterationBudget?: number; parentSessionId?: SessionId } = {},
): Promise<Session> {
  const created = await storage.createSession({
    orgId: ORG,
    actor: { kind: 'user', userId: USER },
    iterationBudget: opts.iterationBudget ?? 100,
    ...(opts.parentSessionId !== undefined ? { parentSessionId: opts.parentSessionId } : {}),
  });
  if (!created.isOk()) throw new Error('seed: createSession failed');
  return created.value;
}

function ctxFor(session: Session, toolCallId = 'tc_test'): ToolContext {
  return {
    orgId: session.orgId,
    sessionId: session.id,
    actor: session.actor,
    workingCopyId: workingCopyId('00000000-0000-7000-8000-0000000000aa'),
    signal: new AbortController().signal,
    toolCallId,
  };
}

describe('makeDelegateTaskTool', () => {
  it('exposes the right name and schemas', () => {
    const tool = makeDelegateTaskTool({ storage: makeStorage() });
    expect(tool.name).toBe('delegate_task');
    expect(typeof tool.inputSchema).toBe('object');
    expect(typeof tool.outputSchema).toBe('object');
  });

  it('creates a child session + task row + dispatch event on success', async () => {
    const storage = makeStorage();
    const parent = await seedParent(storage);
    const tool = makeDelegateTaskTool({ storage });

    const r = await tool.execute(
      { goal: 'inspect foo.test.js', context: 'parent has been running for 3 turns' },
      ctxFor(parent, 'tc_a'),
    );
    expect(r.isOk()).toBe(true);
    if (!r.isOk()) return;

    expect(r.value.status).toBe('pending');
    expect(typeof r.value.taskId).toBe('string');
    expect(typeof r.value.childSessionId).toBe('string');

    expect(storage.tasks.size).toBe(1);
    const task = [...storage.tasks.values()][0];
    expect(task?.parentSessionId).toBe(parent.id);
    expect(task?.brief.toolCallId).toBe('tc_a');
    expect(task?.brief.goal).toBe('inspect foo.test.js');
    expect(task?.childSessionId).not.toBeNull();

    expect(storage.sessions.size).toBe(2);
    const child = [...storage.sessions.values()].find((s) => s.id !== parent.id);
    expect(child?.parentSessionId).toBe(parent.id);
    expect(child?.state.kind).toBe('running');

    const childMsgs = storage.messages.get(child?.id ?? parent.id) ?? [];
    expect(childMsgs.length).toBe(1);
    expect(childMsgs[0]?.role).toBe('user');
  });

  it('rejects recursive delegation when current session is already a child', async () => {
    const storage = makeStorage();
    const grandparent = await seedParent(storage);
    const parent = await seedParent(storage, { parentSessionId: grandparent.id });
    const tool = makeDelegateTaskTool({ storage });

    const r = await tool.execute(
      { goal: 'recurse', context: 'try to spawn a child' },
      ctxFor(parent, 'tc_x'),
    );
    expect(r.isErr()).toBe(true);
    if (r.isErr()) {
      expect(r.error.toolName).toBe('delegate_task');
      expect(r.error.reason).toContain('recursion blocked');
    }
  });

  it('honors a configurable maxDepth (allows depth=2 when configured)', async () => {
    const storage = makeStorage();
    const grandparent = await seedParent(storage);
    const parent = await seedParent(storage, { parentSessionId: grandparent.id });
    const tool = makeDelegateTaskTool({ storage, maxDepth: 2 });

    const r = await tool.execute(
      { goal: 'g', context: 'c' },
      ctxFor(parent, 'tc_x'),
    );
    expect(r.isOk()).toBe(true);
  });

  it('rejects when concurrency cap is reached', async () => {
    const storage = makeStorage();
    const parent = await seedParent(storage);
    const tool = makeDelegateTaskTool({ storage, concurrency: 2 });

    expect((await tool.execute({ goal: 'a', context: 'c' }, ctxFor(parent, 'tc_a'))).isOk()).toBe(true);
    expect((await tool.execute({ goal: 'b', context: 'c' }, ctxFor(parent, 'tc_b'))).isOk()).toBe(true);

    const third = await tool.execute({ goal: 'c', context: 'c' }, ctxFor(parent, 'tc_c'));
    expect(third.isErr()).toBe(true);
    if (third.isErr()) expect(third.error.reason).toContain('concurrency cap');
  });

  it('child inherits remaining-budget / 2, min 5', async () => {
    const storage = makeStorage();
    const parent = await seedParent(storage, { iterationBudget: 40 });
    storage.sessions.set(parent.id, { ...parent, iterationsUsed: 10 });
    const reloaded = storage.sessions.get(parent.id);
    if (reloaded === undefined) throw new Error('reload failed');

    const tool = makeDelegateTaskTool({ storage });
    const r = await tool.execute({ goal: 'g', context: 'c' }, ctxFor(reloaded, 'tc_a'));
    if (!r.isOk()) throw new Error('expected ok');
    const child = [...storage.sessions.values()].find((s) => s.id !== parent.id);
    // (40 - 10) / 2 = 15
    expect(child?.iterationBudget).toBe(15);
  });

  it('exposes default cap constants', () => {
    expect(DEFAULT_MAX_DEPTH).toBe(1);
    expect(DEFAULT_CONCURRENCY).toBe(3);
  });
});

describe('extractDelegatedTaskIds', () => {
  it('returns empty when no delegate_task results', () => {
    expect(
      extractDelegatedTaskIds([
        { toolName: 'read', result: { content: 'x' } },
        { toolName: 'glob', result: { paths: [] } },
      ]),
    ).toEqual([]);
  });

  it('extracts taskIds from delegate_task results', () => {
    const r = extractDelegatedTaskIds([
      { toolName: 'delegate_task', result: { taskId: 'tid-1', childSessionId: 'cs-1', status: 'pending' } },
      { toolName: 'read', result: { content: 'x' } },
      { toolName: 'delegate_task', result: { taskId: 'tid-2', childSessionId: 'cs-2', status: 'pending' } },
    ]);
    expect(r.map(String)).toEqual(['tid-1', 'tid-2']);
  });

  it('skips delegate_task results that lack a taskId', () => {
    const r = extractDelegatedTaskIds([
      { toolName: 'delegate_task', result: null },
      { toolName: 'delegate_task', result: { error: 'whatever' } },
    ]);
    expect(r).toEqual([]);
  });
});
