import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { err, ok, type Result } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import { readUIMessageStream, type UIMessage, type UIMessageChunk } from 'ai';
import type { AgentEvent } from '@zuno-ai/shared';
import type { BetterAuthInstance } from '@zuno-ai/auth';
import { buildRoutes } from './routes.js';

/**
 * Build a typed-but-empty `BetterAuthInstance` stub. The auth path the
 * route tests exercise is the internal-token branch (the
 * `x-zuno-internal-token` header) — Better Auth itself is never
 * invoked, so the stub only needs to satisfy the TS interface.
 * `BetterAuthInstance` is the return type of `createBetterAuthInstance`,
 * a deep object that's impractical to mock structurally.
 */
function stubBetterAuth(): BetterAuthInstance {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return {} as BetterAuthInstance;
}

function hasSessionId(x: unknown): x is { sessionId: string } {
  return (
    typeof x === 'object' &&
    x !== null &&
    typeof Reflect.get(x, 'sessionId') === 'string'
  );
}
import { createDirectSystemSandbox } from '@zuno-ai/sandbox-direct-system';
import type {
  AppendEventInput,
  AppendMessageInput,
  CreateSessionInput,
  CreateWorkingCopyInput,
  EventRow,
  Message,
  Session,
  Storage,
  StorageError,
  Workspace,
  WorkingCopy,
} from '@zuno-ai/storage/interface';
import {
  eventSequence,
  messageId,
  newId,
  orgId,
  sessionId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno-ai/shared';

describe('buildRoutes attached environments', () => {
  it('binds an attached direct-system root during create-run', async () => {
    const baseRoot = await mkdtemp(join(tmpdir(), 'zuno-routes-attached-'));
    const projectRoot = join(baseRoot, 'project-a');
    await mkdir(projectRoot, { recursive: true });
    await writeFile(join(projectRoot, 'README.md'), '# Attached route test\n', 'utf8');

    const storage = createMemoryStorage();
    const sandbox = createDirectSystemSandbox({ rootDir: baseRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: false, internalToken: 'internal-token', betterAuth: stubBetterAuth() },
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-zuno-internal-token': 'internal-token',
        },
        body: JSON.stringify({
          prompt: 'Read README.md and summarize it.',
          attachedEnvironment: { kind: 'direct-system', sandboxRef: 'project-a' },
        }),
      }),
    );

    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    if (!hasSessionId(body)) throw new Error('unexpected createRun response shape');
    const stored = await storage.getSession(sessionId(body.sessionId));
    if (!stored.isOk()) throw new Error(`getSession failed: ${JSON.stringify(stored.error)}`);
    expect(stored.value.workspaceState).toBe('active');
    const wcId = stored.value.workingCopyId;
    if (wcId === null) throw new Error('expected workingCopyId after attached env bind');

    const read = await sandbox.readFile(wcId, { path: 'README.md' });
    if (!read.isOk()) throw new Error(`readFile failed: ${JSON.stringify(read.error)}`);
    expect(read.value.content).toContain('Attached route test');
  });
});

function createMemoryStorage(): Storage {
  const sessions = new Map<string, Session>();
  const workspaces = new Map<string, Workspace>();
  const workingCopies = new Map<string, WorkingCopy>();
  const messages = new Map<string, Message[]>();
  const events = new Map<string, EventRow[]>();
  const ORG = orgId('00000000-0000-7000-8000-000000000001');
  const USER = userId('00000000-0000-7000-8000-000000000002');

  function notImpl<T>(name: string): Promise<Result<T, StorageError>> {
    return Promise.resolve(err({ kind: 'unavailable', reason: `not implemented: ${name}` }));
  }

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
      void ORG;
      void USER;
      return ok(session);
    },
    async getSession(id) {
      const session = sessions.get(String(id));
      return session !== undefined
        ? ok(session)
        : err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
    },
    async listSessionsForUser() {
      return ok([...sessions.values()]);
    },
    async updateSessionState(id, state) {
      const session = sessions.get(String(id));
      if (session === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...session, state });
      return ok(undefined);
    },
    async setSessionIterations() {
      return ok(undefined);
    },
    async setSessionWorkspace(id, workspaceIdValue, workingCopyIdValue) {
      const session = sessions.get(String(id));
      if (session === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...session, workspaceId: workspaceIdValue, workingCopyId: workingCopyIdValue });
      return ok(undefined);
    },
    async setHeartbeat() {
      return ok(undefined);
    },
    async reapStaleSessions() {
      return ok([]);
    },
    async appendMessage(input: AppendMessageInput) {
      const list = messages.get(String(input.sessionId)) ?? [];
      const msg: UIMessage = {
        id: String(messageId(newId())),
        role: input.role,
        parts: [...input.parts],
      };
      list.push(msg);
      messages.set(String(input.sessionId), list);
      return ok(msg);
    },
    async updateMessageParts(messageIdValue, parts) {
      void messageIdValue;
      void parts;
      return ok(undefined);
    },
    async getMessages(sessionIdValue) {
      return ok(messages.get(String(sessionIdValue)) ?? []);
    },
    createTask: () => notImpl('createTask'),
    getTask: () => notImpl('getTask'),
    listChildTasks: () => notImpl('listChildTasks'),
    findTaskByChildSession: () => notImpl('findTaskByChildSession'),
    updateTaskStatus: () => notImpl('updateTaskStatus'),
    completeTask: () => notImpl('completeTask'),
    async appendEvent(input: AppendEventInput) {
      const rows = events.get(String(input.sessionId)) ?? [];
      const row: EventRow = {
        id: newId(),
        sessionId: input.sessionId,
        sequence: eventSequence(rows.length + 1),
        event: input.event,
        createdAt: new Date(),
      };
      rows.push(row);
      events.set(String(input.sessionId), rows);
      return ok(row);
    },
    async getEvents(sessionIdValue) {
      return ok(events.get(String(sessionIdValue)) ?? []);
    },
    subscribeEvents: (sid, after) => {
      const all = events.get(String(sid)) ?? [];
      const afterSeq = after !== undefined ? Number(after) : 0;
      let i = 0;
      for (; i < all.length; i += 1) {
        const row = all[i];
        if (row === undefined) break;
        if (Number(row.sequence) > afterSeq) break;
      }
      return {
        [Symbol.asyncIterator]() {
          return {
            next() {
              const row = all[i];
              if (row === undefined) {
                return Promise.resolve({ value: undefined, done: true as const });
              }
              i += 1;
              return Promise.resolve({ value: row, done: false as const });
            },
          };
        },
      };
    },
    createSchedule: () => notImpl('createSchedule'),
    getSchedule: () => notImpl('getSchedule'),
    listDueSchedules: () => notImpl('listDueSchedules'),
    markScheduleFired: () => notImpl('markScheduleFired'),
    pauseSchedule: () => notImpl('pauseSchedule'),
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
    async getWorkspace() {
      return ok(null);
    },
    async createWorkingCopy(input: CreateWorkingCopyInput) {
      const id = input.id ?? workingCopyId(newId());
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
    async destroyWorkingCopy(id) {
      workingCopies.delete(String(id));
      return ok(undefined);
    },
    listOrgMemory: () => notImpl('listOrgMemory'),
    listUserMemory: () => notImpl('listUserMemory'),
    appendMemory: () => notImpl('appendMemory'),
    removeMemory: () => notImpl('removeMemory'),
    appendMemoryDraft: () => notImpl('appendMemoryDraft'),
    listMemoryDrafts: () => notImpl('listMemoryDrafts'),
    promoteMemoryDraft: () => notImpl('promoteMemoryDraft'),
    setOrgSecret: () => notImpl('setOrgSecret'),
    async getOrgSecrets() {
      return err({ kind: 'unavailable', reason: 'no encryption key in test' });
    },
    listOrgSecretNames: () => notImpl('listOrgSecretNames'),
    removeOrgSecret: () => notImpl('removeOrgSecret'),
    incrementMemoryHits: () => notImpl('incrementMemoryHits'),
    async setWorkspaceState(id, state, archiveRef, workingCopyIdValue) {
      const session = sessions.get(String(id));
      if (session === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), {
        ...session,
        workspaceState: state,
        archiveRef: archiveRef !== undefined ? archiveRef : session.archiveRef,
        workingCopyId: workingCopyIdValue !== undefined ? workingCopyIdValue : session.workingCopyId,
      });
      return ok(undefined);
    },
    async touchActivity(id) {
      const session = sessions.get(String(id));
      if (session === undefined) return err({ kind: 'not_found', resource: 'agent_session', id: String(id) });
      sessions.set(String(id), { ...session, lastActivityAt: new Date() });
      return ok(undefined);
    },
    async listSessionsByWorkspaceState() {
      return ok([]);
    },
    mapThread: () => notImpl('mapThread'),
    getSessionForThread: () => notImpl('getSessionForThread'),
    transaction: () => notImpl('transaction'),
    close: () => Promise.resolve(),
  };
}

describe('GET /agent/runs/:id/events — AI SDK v6 UIMessage stream wire', () => {
  it('emits v6 headers, well-formed chunks parsed by uiMessageChunkSchema, and a [DONE] terminator', async () => {
    const baseRoot = await mkdtemp(join(tmpdir(), 'zuno-routes-events-'));
    const storage = createMemoryStorage();
    const sandbox = createDirectSystemSandbox({ rootDir: baseRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: false, internalToken: 'internal-token', betterAuth: stubBetterAuth() },
    });

    const sid = sessionId(newId());
    // Pre-seed a typical multi-turn run: created → turn → text triple →
    // tool call/result → finish. Covers canonical parts and the data-zuno-*
    // path is exercised in the translator's own unit tests.
    const seed = async (event: AgentEvent): Promise<void> => {
      const r = await storage.appendEvent({ sessionId: sid, event });
      if (!r.isOk()) throw new Error('seed failed');
    };
    await seed({
      kind: 'agent.run.created',
      payload: {
        actor: { kind: 'user', userId: userId('00000000-0000-7000-8000-00000000000a') },
        promptPreview: 'hi',
      },
    });
    await seed({ kind: 'agent.turn.started', payload: { turnIndex: 0 } });
    await seed({
      kind: 'agent.message.text_start',
      payload: { turnIndex: 0, textPartId: 't1' },
    });
    await seed({
      kind: 'agent.message.token',
      payload: { turnIndex: 0, textPartId: 't1', delta: 'he' },
    });
    await seed({
      kind: 'agent.message.token',
      payload: { turnIndex: 0, textPartId: 't1', delta: 'llo' },
    });
    await seed({
      kind: 'agent.message.text_end',
      payload: { turnIndex: 0, textPartId: 't1' },
    });
    await seed({
      kind: 'agent.tool.called',
      payload: {
        toolCallId: 'tc_1',
        tool: 'bash',
        argsSummary: '{cmd:ls}',
        input: { cmd: 'ls' },
      },
    });
    await seed({
      kind: 'agent.tool.completed',
      payload: {
        toolCallId: 'tc_1',
        status: 'ok',
        summary: 'README.md',
        output: { stdout: 'README.md\n', exitCode: 0 },
      },
    });
    await seed({
      kind: 'agent.run.completed',
      payload: { finalMessageId: messageId(newId()), artifacts: [] },
    });

    const res = await app.fetch(
      new Request(`http://test/agent/runs/${String(sid)}/events`, {
        headers: { 'x-zuno-internal-token': 'internal-token' },
      }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('x-vercel-ai-ui-message-stream')).toBe('v1');
    expect(res.headers.get('cache-control')).toContain('no-cache');
    expect(res.headers.get('x-accel-buffering')).toBe('no');

    const body = await res.text();
    const frames = body.split('\n\n').filter((f) => f.length > 0);
    // Last frame is the [DONE] terminator.
    expect(frames.at(-1)).toBe('data: [DONE]');

    function isChunk(x: unknown): x is UIMessageChunk {
      return x !== null && typeof x === 'object' && typeof Reflect.get(x, 'type') === 'string';
    }
    const chunks: UIMessageChunk[] = [];
    for (const f of frames.slice(0, -1)) {
      expect(f.startsWith('data: ')).toBe(true);
      const parsed: unknown = JSON.parse(f.slice('data: '.length));
      if (!isChunk(parsed)) throw new Error('non-chunk frame');
      chunks.push(parsed);
    }

    // Cross-validation: feed our chunks through AI SDK v6's own consumer.
    // If `readUIMessageStream` produces a UIMessage without firing onError,
    // `useChat` will too — that's the load-bearing assertion.
    const errors: unknown[] = [];
    const consumed: UIMessage[] = [];
    const replay = new ReadableStream<UIMessageChunk>({
      start(ctrl) {
        for (const c of chunks) ctrl.enqueue(c);
        ctrl.close();
      },
    });
    for await (const m of readUIMessageStream({ stream: replay, onError: (e) => errors.push(e) })) {
      consumed.push(m);
    }
    expect(errors).toEqual([]);
    expect(consumed.length).toBeGreaterThan(0);

    const types = chunks.map((c) => c.type);
    expect(types).toEqual([
      'start',
      'start-step',
      'text-start',
      'text-delta',
      'text-delta',
      'text-end',
      'tool-input-available',
      'tool-output-available',
      'finish',
    ]);
  });
});
