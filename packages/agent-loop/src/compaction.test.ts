import { describe, expect, it } from 'vitest';
import { err, ok, type Result } from 'neverthrow';
import type { CoreMessage, LanguageModelV1 } from 'ai';
import type { LanguageModelV1CallOptions } from '@ai-sdk/provider';
import {
  newId,
  orgId,
  sessionId as brandSessionId,
  userId,
  type SessionId,
  type UserId,
} from '@zuno/shared';
import type {
  AppendMessageInput,
  CreateSessionInput,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  UIMessagePart,
} from '@zuno/storage/interface';
import {
  compactIfNeeded,
  decideCompaction,
  estimateMessageTokens,
  splitSession,
} from './compaction.js';

const ORG = orgId('00000000-0000-7000-8000-000000000001');
const USER = userId('00000000-0000-7000-8000-000000000002');

type DoGenerateReturn = Awaited<ReturnType<LanguageModelV1['doGenerate']>>;

function mockSummaryModel(summary: string): {
  readonly model: LanguageModelV1;
  readonly calls: { count: number };
} {
  const calls = { count: 0 };
  const model: LanguageModelV1 = {
    specificationVersion: 'v1',
    provider: 'mock',
    modelId: 'mock-summary',
    defaultObjectGenerationMode: 'json',
    doGenerate: (_a: LanguageModelV1CallOptions): Promise<DoGenerateReturn> => {
      calls.count += 1;
      return Promise.resolve({
        rawCall: { rawPrompt: '', rawSettings: {} },
        finishReason: 'stop',
        usage: { promptTokens: 100, completionTokens: 50 },
        text: summary,
      });
    },
    doStream: () => Promise.reject(new Error('doStream not used')),
  };
  return { model, calls };
}

function userMsg(text: string): CoreMessage {
  return { role: 'user', content: text };
}

function bigMsg(charCount: number): CoreMessage {
  return { role: 'user', content: 'x'.repeat(charCount) };
}

interface InMemoryStorage extends Storage {
  readonly sessions: Map<SessionId, Session>;
  readonly messages: Map<SessionId, Message[]>;
}

function makeInMemoryStorage(): InMemoryStorage {
  const sessions = new Map<SessionId, Session>();
  const messages = new Map<SessionId, Message[]>();
  function notImpl(name: string): () => Promise<never> {
    return () => Promise.reject(new Error(`${name} not implemented`));
  }
  const storage: InMemoryStorage = {
    sessions,
    messages,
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
    getSession: async (id: SessionId): Promise<Result<Session, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'session', id });
      return ok(s);
    },
    listSessionsForUser: async (
      _u: UserId,
      _o: ListOpts,
    ): Promise<Result<readonly Session[], StorageError>> => ok([]),
    updateSessionState: async (
      id: SessionId,
      state: SessionState,
    ): Promise<Result<void, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'session', id });
      sessions.set(id, { ...s, state });
      return ok(undefined);
    },
    setHeartbeat: async () => ok(undefined),
    setSessionIterations: async () => ok(undefined),
    setSessionWorkspace: async () => ok(undefined),
    reapStaleSessions: async () => ok([]),
    appendMessage: async (
      input: AppendMessageInput,
    ): Promise<Result<Message, StorageError>> => {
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
    createTask: notImpl('createTask'),
    getTask: notImpl('getTask'),
    listChildTasks: notImpl('listChildTasks'),
    findTaskByChildSession: notImpl('findTaskByChildSession'),
    updateTaskStatus: notImpl('updateTaskStatus'),
    completeTask: notImpl('completeTask'),
    appendEvent: notImpl('appendEvent'),
    getEvents: notImpl('getEvents'),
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

describe('decideCompaction', () => {
  it('does not compact under threshold', () => {
    const d = decideCompaction(50_000, 200_000);
    expect(d.compact).toBe(false);
  });
  it('compacts at or above threshold', () => {
    const d = decideCompaction(150_000, 200_000);
    expect(d.compact).toBe(true);
  });
});

describe('estimateMessageTokens', () => {
  it('approximates 4 chars per token', () => {
    const msgs: CoreMessage[] = [userMsg('a'.repeat(40))];
    // 40/4 = 10 + 4 (role overhead) ≈ 14
    expect(estimateMessageTokens(msgs)).toBeGreaterThanOrEqual(10);
    expect(estimateMessageTokens(msgs)).toBeLessThanOrEqual(20);
  });
  it('sums across multiple messages', () => {
    const a = estimateMessageTokens([userMsg('x'.repeat(40))]);
    const b = estimateMessageTokens([userMsg('x'.repeat(40)), userMsg('y'.repeat(40))]);
    expect(b).toBeGreaterThan(a);
  });
});

describe('compactIfNeeded', () => {
  const ac = new AbortController();
  const limits = { contextWindowTokens: 1000, threshold: 0.5, recentMessagesKept: 2 };

  it('returns no_change when under threshold', async () => {
    const { model, calls } = mockSummaryModel('summary text');
    const messages: CoreMessage[] = [userMsg('hi'), userMsg('there')];
    const r = await compactIfNeeded(model, messages, limits, ac.signal);
    expect(r.kind).toBe('no_change');
    expect(calls.count).toBe(0);
  });

  it('returns no_change when message count is at or below recent-kept floor', async () => {
    const { model, calls } = mockSummaryModel('s');
    const huge: CoreMessage[] = [bigMsg(2000), bigMsg(2000)];
    const r = await compactIfNeeded(model, huge, limits, ac.signal);
    expect(r.kind).toBe('no_change');
    expect(calls.count).toBe(0);
  });

  it('compacts older messages and returns summary + recent', async () => {
    const { model, calls } = mockSummaryModel('files: foo.ts, bar.ts; tests: passing');
    const msgs: CoreMessage[] = [
      bigMsg(800),
      bigMsg(800),
      bigMsg(800),
      userMsg('most recent A'),
      userMsg('most recent B'),
    ];
    const r = await compactIfNeeded(model, msgs, limits, ac.signal);
    expect(r.kind).toBe('compacted');
    if (r.kind !== 'compacted') return;
    expect(calls.count).toBe(1);
    expect(r.compactedCount).toBe(3);
    expect(r.messages.length).toBe(3);
    expect(r.messages[0]?.role).toBe('system');
    expect(typeof r.messages[0]?.content).toBe('string');
    if (typeof r.messages[0]?.content === 'string') {
      expect(r.messages[0].content).toContain('Earlier in this session');
      expect(r.messages[0].content).toContain('files: foo.ts');
    }
    expect(r.messages[1]).toEqual(msgs[3]);
    expect(r.messages[2]).toEqual(msgs[4]);
  });

  it('signals split_required when summary + recent still exceed threshold', async () => {
    const { model } = mockSummaryModel('s'.repeat(50));
    const msgs: CoreMessage[] = [
      bigMsg(2000),
      bigMsg(2000),
      bigMsg(2000),
      bigMsg(2000),
      bigMsg(2000),
    ];
    const r = await compactIfNeeded(
      model,
      msgs,
      { contextWindowTokens: 1000, threshold: 0.5, recentMessagesKept: 2 },
      ac.signal,
    );
    expect(r.kind).toBe('split_required');
    if (r.kind === 'split_required') {
      expect(r.recentMessages.length).toBe(2);
    }
  });
});

describe('splitSession', () => {
  it('creates a child session with parentSessionId, summary seeded as user message, running state', async () => {
    const storage = makeInMemoryStorage();
    const parentCreated = await storage.createSession({
      orgId: ORG,
      actor: { kind: 'user', userId: USER },
      iterationBudget: 100,
    });
    if (!parentCreated.isOk()) throw new Error('parent create failed');
    const parent = parentCreated.value;

    const r = await splitSession({
      storage,
      parent,
      summary: 'edited foo.ts; tests passing.',
    });
    expect(r.isOk()).toBe(true);
    if (!r.isOk()) return;

    const child = storage.sessions.get(r.value.newSessionId);
    expect(child).toBeDefined();
    expect(child?.parentSessionId).toBe(parent.id);
    expect(child?.state.kind).toBe('running');
    expect(child?.iterationBudget).toBe(100);

    const childMsgs = storage.messages.get(r.value.newSessionId) ?? [];
    expect(childMsgs.length).toBe(1);
    expect(childMsgs[0]?.role).toBe('user');
    const part = childMsgs[0]?.parts[0];
    if (part?.type === 'text') {
      expect(part.text).toContain('edited foo.ts');
      expect(part.text).toContain(parent.id);
    }

    // Parent remains intact (compaction does not delete parent state).
    expect(storage.sessions.get(parent.id)?.state.kind).toBe('pending');
  });

  it('child inherits remaining budget = parent.budget - parent.iterationsUsed (min 1)', async () => {
    const storage = makeInMemoryStorage();
    const parentCreated = await storage.createSession({
      orgId: ORG,
      actor: { kind: 'user', userId: USER },
      iterationBudget: 50,
    });
    if (!parentCreated.isOk()) throw new Error('parent create failed');
    const parent = parentCreated.value;
    storage.sessions.set(parent.id, { ...parent, iterationsUsed: 30 });

    const reloaded = storage.sessions.get(parent.id);
    if (reloaded === undefined) throw new Error('reload failed');
    const r = await splitSession({ storage, parent: reloaded, summary: 'ctx' });
    if (!r.isOk()) throw new Error('split failed');
    const child = storage.sessions.get(r.value.newSessionId);
    expect(child?.iterationBudget).toBe(20);
  });
});
