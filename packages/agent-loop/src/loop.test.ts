import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { err, ok, type Result } from 'neverthrow';
import { simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import type {
  LanguageModelV3,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from '@ai-sdk/provider';
import {
  eventSequence,
  newId,
  orgId,
  sessionId as brandSessionId,
  userId,
  type EventSequence,
  type MessageId,
  type SessionId,
  type UserId,
} from '@zuno-ai/shared';
import type {
  AppendEventInput,
  AppendMessageInput,
  CreateSessionInput,
  EventRow,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  UIMessagePart,
} from '@zuno-ai/storage/interface';
import type { Sandbox, SandboxError } from '@zuno-ai/sandbox/interface';
import type { MemoryProvider } from '@zuno-ai/memory/interface';
import type { SkillRepository } from '@zuno-ai/skills/interface';
import type { SkillSummary } from '@zuno-ai/shared';
import { classifyStreamError, createAgentLoop } from './loop.js';
import type { AgentLoopDeps } from './deps.js';

const uuidV7 = (suffix: string): string =>
  ['00000000', '0000', '7000', '8000', suffix.padStart(12, '0')].join('-');
const ORG = orgId(uuidV7('1'));
const USER = userId(uuidV7('2'));

interface InMemoryStorage extends Storage {
  readonly sessions: Map<SessionId, Session>;
  readonly messages: Map<SessionId, Message[]>;
  readonly events: Map<SessionId, EventRow[]>;
}

function makeInMemoryStorage(): InMemoryStorage {
  const sessions = new Map<SessionId, Session>();
  const messages = new Map<SessionId, Message[]>();
  const events = new Map<SessionId, EventRow[]>();
  let nextSeq = 0;
  function notImpl(name: string): () => Promise<never> {
    return () => Promise.reject(new Error(`${name} not implemented in test`));
  }

  const storage: InMemoryStorage = {
    sessions,
    messages,
    events,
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
      events.set(id, []);
      return Promise.resolve(ok(sess));
    },
    getSession: async (id: SessionId): Promise<Result<Session, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      return ok(s);
    },
    listSessionsForUser: async (
      _uid: UserId,
      _opts: ListOpts,
    ): Promise<Result<readonly Session[], StorageError>> => ok([]),
    updateSessionState: async (
      id: SessionId,
      state: SessionState,
    ): Promise<Result<void, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      sessions.set(id, {
        ...s,
        state,
        endedAt: state.kind === 'completed' || state.kind === 'failed' ? new Date() : s.endedAt,
        endReason: state.kind === 'failed' ? state.reason : s.endReason,
      });
      return ok(undefined);
    },
    setHeartbeat: async (id: SessionId, at: Date): Promise<Result<void, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      sessions.set(id, { ...s, heartbeatAt: at });
      return ok(undefined);
    },
    setSessionIterations: async (
      id: SessionId,
      used: number,
    ): Promise<Result<void, StorageError>> => {
      const s = sessions.get(id);
      if (s === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
      sessions.set(id, { ...s, iterationsUsed: used });
      return ok(undefined);
    },
    setSessionWorkspace: async () => ok(undefined),
    reapStaleSessions: async (
      _thresholdMs: number,
    ): Promise<Result<readonly SessionId[], StorageError>> => ok([]),
    appendMessage: async (input: AppendMessageInput): Promise<Result<Message, StorageError>> => {
      const id = newId();
      const msg: Message = {
        id,
        role: input.role,
        parts: [...input.parts],
      };
      const arr = messages.get(input.sessionId) ?? [];
      arr.push(msg);
      messages.set(input.sessionId, arr);
      return ok(msg);
    },
    updateMessageParts: async (
      id: MessageId,
      parts: readonly UIMessagePart[],
    ): Promise<Result<void, StorageError>> => {
      for (const arr of messages.values()) {
        const idx = arr.findIndex((m) => m.id === id);
        if (idx !== -1) {
          const prev = arr[idx];
          if (prev !== undefined) {
            arr[idx] = {
              ...prev,
              parts: [...parts],
            };
          }
          return ok(undefined);
        }
      }
      return err({ kind: 'not_found', resource: 'message', id });
    },
    getMessages: async (
      sid: SessionId,
      _opts?: ListOpts,
    ): Promise<Result<readonly Message[], StorageError>> => ok(messages.get(sid) ?? []),
    createTask: notImpl('createTask'),
    getTask: notImpl('getTask'),
    listChildTasks: notImpl('listChildTasks'),
    // findTaskByChildSession returns ok(null) to model "this is a top-level
    // session with no parent task" — every test in this file uses
    // top-level sessions, and the loop calls this on terminal transitions to
    // notify a parent (no-op when null).
    findTaskByChildSession: async () => ok(null),
    updateTaskStatus: notImpl('updateTaskStatus'),
    completeTask: notImpl('completeTask'),
    appendEvent: async (input: AppendEventInput): Promise<Result<EventRow, StorageError>> => {
      nextSeq += 1;
      const row: EventRow = {
        id: newId(),
        sessionId: input.sessionId,
        sequence: eventSequence(nextSeq),
        event: input.event,
        createdAt: new Date(),
      };
      const arr = events.get(input.sessionId) ?? [];
      arr.push(row);
      events.set(input.sessionId, arr);
      return ok(row);
    },
    getEvents: async (sid, after) => {
      const all = events.get(sid) ?? [];
      const cutoff = after !== undefined ? Number(after) : 0;
      return ok(all.filter((e) => Number(e.sequence) > cutoff));
    },
    subscribeEvents: (_sid: SessionId, _after?: EventSequence) => {
      return {
        [Symbol.asyncIterator]() {
          return { next: () => Promise.resolve({ value: undefined, done: true as const }) };
        },
      };
    },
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
    // Lifecycle methods (#50): the loop calls touchActivity on every
    // turn boundary; stubbed as no-op-success so tests don't have to
    // implement them. setWorkspaceState fires only on lazy-provision +
    // resume paths, neither of which the loop tests exercise (no
    // sandbox-touching tools, or workingCopyId is pre-attached).
    setWorkspaceState: () => Promise.resolve(ok(undefined)),
    touchActivity: () => Promise.resolve(ok(undefined)),
    listSessionsByWorkspaceState: () => Promise.resolve(ok([])),
    transaction: notImpl('transaction'),
    close: () => Promise.resolve(),
  };
  return storage;
}

function makeStubSandbox(): Sandbox {
  const fail = (): Promise<Result<never, SandboxError>> =>
    Promise.resolve(err({ kind: 'unavailable' as const, reason: 'stub sandbox' }));
  return {
    provisionWorkspace: fail,
    snapshot: fail,
    createWorkingCopy: fail,
    attachWorkingCopy: fail,
    destroyWorkingCopy: () => Promise.resolve(ok(undefined)),
    pauseWorkingCopy: () => Promise.resolve(ok(undefined)),
    resumeWorkingCopy: () => Promise.resolve(ok(undefined)),
    archiveWorkingCopy: () =>
      Promise.resolve(err({ kind: 'unsupported_operation', reason: 'stub' } as const)),
    restoreFromArchive: () =>
      Promise.resolve(err({ kind: 'unsupported_operation', reason: 'stub' } as const)),
    readFile: fail,
    writeFile: fail,
    editFile: fail,
    glob: fail,
    exec: fail,
    fetchHttp: fail,
    health: () => Promise.resolve(ok({ ok: true } as const)),
  };
}

function makeStubSkills(): SkillRepository {
  return {
    list: () => Promise.resolve(ok([])),
    load: (_s, name) => Promise.resolve(err({ kind: 'not_found' as const, name })),
    loadSupporting: () => Promise.resolve(ok('')),
  };
}

function makeStubMemory(): MemoryProvider {
  return {
    name: 'stub',
    buildSystemPromptBlock: () => Promise.resolve(ok('')),
    prefetch: () => Promise.resolve(ok('')),
    syncTurn: () => Promise.resolve(ok(undefined)),
    toolDefinitions: () => [],
    handleToolCall: () => Promise.resolve(ok(undefined)),
  };
}

type DoStreamReturn = Awaited<ReturnType<LanguageModelV3['doStream']>>;

interface MockImpl {
  readonly doGenerate?: LanguageModelV3['doGenerate'];
  readonly doStream?: LanguageModelV3['doStream'];
}

function makeMockModel(impl: MockImpl): LanguageModelV3 {
  return new MockLanguageModelV3({
    ...(impl.doGenerate !== undefined ? { doGenerate: impl.doGenerate } : {}),
    ...(impl.doStream !== undefined ? { doStream: impl.doStream } : {}),
  });
}

// Tests express stream chunks in a legacy v4-shaped form; this translates
// them into v3 provider-level chunks (text-start/text-delta/text-end
// triplets, nested usage). Keeps the test bodies readable.
type LegacyChunk =
  | { readonly type: 'text-delta'; readonly textDelta: string }
  | {
      readonly type: 'tool-call';
      readonly toolCallType: 'function';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly args: string;
    }
  | {
      readonly type: 'finish';
      readonly finishReason: 'stop' | 'tool-calls';
      readonly usage: { readonly promptTokens: number; readonly completionTokens: number };
    }
  | { readonly type: 'error'; readonly error: unknown };

function v3UsageOf(promptTokens: number, completionTokens: number): LanguageModelV3Usage {
  return {
    inputTokens: {
      total: promptTokens,
      noCache: promptTokens,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: completionTokens,
      text: completionTokens,
      reasoning: undefined,
    },
  };
}

function streamOf(...chunks: readonly LegacyChunk[]): DoStreamReturn {
  const out: LanguageModelV3StreamPart[] = [{ type: 'stream-start', warnings: [] }];
  let nextTextId = 0;
  for (const c of chunks) {
    if (c.type === 'text-delta') {
      const id = `t${String(nextTextId++)}`;
      out.push({ type: 'text-start', id });
      out.push({ type: 'text-delta', id, delta: c.textDelta });
      out.push({ type: 'text-end', id });
    } else if (c.type === 'tool-call') {
      out.push({
        type: 'tool-call',
        toolCallId: c.toolCallId,
        toolName: c.toolName,
        input: c.args,
      });
    } else if (c.type === 'finish') {
      out.push({
        type: 'finish',
        finishReason: { unified: c.finishReason, raw: c.finishReason },
        usage: v3UsageOf(c.usage.promptTokens, c.usage.completionTokens),
      });
    } else {
      // c.type === 'error'
      out.push({ type: 'error', error: c.error });
    }
  }
  return { stream: simulateReadableStream({ chunks: out }) };
}

const finishStop: LegacyChunk = {
  type: 'finish',
  finishReason: 'stop',
  usage: { promptTokens: 5, completionTokens: 3 },
};

const finishToolCalls: LegacyChunk = {
  type: 'finish',
  finishReason: 'tool-calls',
  usage: { promptTokens: 5, completionTokens: 3 },
};

async function seed(storage: InMemoryStorage, prompt: string, iterationBudget = 10): Promise<SessionId> {
  const created = await storage.createSession({
    orgId: ORG,
    actor: { kind: 'user', userId: USER },
    iterationBudget,
  });
  if (!created.isOk()) throw new Error('seed: createSession failed');
  await storage.appendMessage({
    sessionId: created.value.id,
    role: 'user',
    parts: [{ type: 'text', text: prompt }],
  });
  return created.value.id;
}

describe('runTurn', () => {
  let storage: InMemoryStorage;
  let sandbox: Sandbox;
  let skills: SkillRepository;
  let memory: MemoryProvider;

  beforeEach(() => {
    storage = makeInMemoryStorage();
    sandbox = makeStubSandbox();
    skills = makeStubSkills();
    memory = makeStubMemory();
  });

  afterEach(async () => {
    await storage.close();
  });

  function loopWith(model: LanguageModelV3) {
    const deps: AgentLoopDeps = { storage, sandbox, memory, skills, model };
    return createAgentLoop(deps);
  }

  it('happy path: model returns final text without tool calls → session marked completed', async () => {
    const sid = await seed(storage, 'fix the failing test in foo.test.js');
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(
          streamOf(
            { type: 'text-delta', textDelta: 'Already passing.' },
            finishStop,
          ),
        ),
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value.outcome.kind).toBe('done');

    const sess = storage.sessions.get(sid);
    expect(sess?.state.kind).toBe('completed');

    const msgs = storage.messages.get(sid) ?? [];
    expect(msgs.length).toBe(2); // user + assistant
    expect(msgs[1]?.role).toBe('assistant');

    const evts = storage.events.get(sid) ?? [];
    const kinds = evts.map((e) => e.event.kind);
    expect(kinds).toContain('agent.turn.started');
    expect(kinds).toContain('agent.message.completed');
    expect(kinds).toContain('agent.run.completed');
  });

  it('tool-call path: model emits a tool call → loop persists call, dispatches, flips to result, returns continue', async () => {
    const sid = await seed(storage, 'find me bar.ts');
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(
          streamOf(
            { type: 'text-delta', textDelta: 'Looking up.' },
            {
              type: 'tool-call',
              toolCallType: 'function',
              toolCallId: 'tc_1',
              toolName: 'glob',
              args: JSON.stringify({ pattern: '*.ts' }),
            },
            finishToolCalls,
          ),
        ),
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value.outcome.kind).toBe('continue');

    const msgs = storage.messages.get(sid) ?? [];
    expect(msgs.length).toBe(2);
    const assistant = msgs[1];
    // The tool call dispatched against the stub sandbox; result state should
    // be flipped to `output-available` (with an error output since the stub
    // sandbox returns unavailable). v6 renders runtime tool calls as
    // `dynamic-tool` UIMessageParts.
    const inv = assistant?.parts.find((p) => p.type === 'dynamic-tool');
    expect(inv).toBeDefined();
    if (inv !== undefined) {
      // narrowed by the .find predicate
      expect(inv.state).toBe('output-available');
    }

    const evts = storage.events.get(sid) ?? [];
    const kinds = evts.map((e) => e.event.kind);
    expect(kinds).toContain('agent.tool.called');
    expect(kinds).toContain('agent.tool.completed');
  });

  it('budget exhaustion: iterationsUsed >= budget → grace turn, then failed', async () => {
    const sid = await seed(storage, 'task', 0); // budget=0 → exhausted immediately
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(
          streamOf(
            { type: 'text-delta', textDelta: 'Wrapping up.' },
            finishStop,
          ),
        ),
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk() && r.value.outcome.kind === 'failed') {
      expect(r.value.outcome.reason).toBe('budget_exhausted');
    } else {
      throw new Error(`expected failed outcome with budget_exhausted, got ${JSON.stringify(r)}`);
    }

    const sess = storage.sessions.get(sid);
    expect(sess?.state.kind).toBe('failed');
    if (sess?.state.kind === 'failed') expect(sess.state.reason).toBe('budget_exhausted');

    const evts = storage.events.get(sid) ?? [];
    const failed = evts.find((e) => e.event.kind === 'agent.run.failed');
    expect(failed).toBeDefined();
  });

  it('rejects non-existent session', async () => {
    const model = makeMockModel({});
    const r = await loopWith(model).runTurn({
      sessionId: brandSessionId('00000000-0000-7000-8000-deadbeef0000'),
    });
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('session_not_found');
  });

  it('rejects already-terminal session', async () => {
    const sid = await seed(storage, 'task');
    await storage.updateSessionState(sid, { kind: 'completed' });
    const model = makeMockModel({});
    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('invalid_state');
  });

  it('crash recovery: a session in pending state advances to running on first turn', async () => {
    const sid = await seed(storage, 'task');
    const sessBefore = storage.sessions.get(sid);
    expect(sessBefore?.state.kind).toBe('pending');

    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(streamOf({ type: 'text-delta', textDelta: 'done' }, finishStop)),
    });
    await loopWith(model).runTurn({ sessionId: sid });

    const sessAfter = storage.sessions.get(sid);
    expect(sessAfter?.state.kind).toBe('completed');
    // Heartbeat was set during the turn.
    expect(sessAfter?.heartbeatAt).toBeInstanceOf(Date);
  });

  it('crash recovery: a worker_lost session is recoverable; runTurn flips it to running', async () => {
    const sid = await seed(storage, 'task');
    await storage.updateSessionState(sid, {
      kind: 'worker_lost',
      lastHeartbeatAt: new Date(Date.now() - 60_000),
    });

    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(streamOf({ type: 'text-delta', textDelta: 'recovered' }, finishStop)),
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);

    const sess = storage.sessions.get(sid);
    expect(sess?.state.kind).toBe('completed');
  });

  it('persists iterationsUsed to storage after each turn (budget guard fires after real N turns)', async () => {
    const sid = await seed(storage, 'multi-turn task', 10);
    // Each turn returns a tool call (so the loop returns `continue`) so we can
    // run runTurn multiple times against the same session.
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(
          streamOf(
            { type: 'text-delta', textDelta: 'looking' },
            {
              type: 'tool-call',
              toolCallType: 'function',
              toolCallId: `tc_${String(Math.random()).slice(2, 8)}`,
              toolName: 'glob',
              args: JSON.stringify({ pattern: '*.ts' }),
            },
            finishToolCalls,
          ),
        ),
    });

    const loop = loopWith(model);
    for (let i = 0; i < 3; i++) {
      const r = await loop.runTurn({ sessionId: sid });
      if (!r.isOk()) throw new Error(`turn ${String(i)}: ${JSON.stringify(r.error)}`);
      expect(r.value.outcome.kind).toBe('continue');
    }

    const sess = storage.sessions.get(sid);
    expect(sess?.iterationsUsed).toBe(3);
  });

  it('retries empty model turns within the same runTurn and succeeds without persisting blank assistant messages', async () => {
    const sid = await seed(storage, 'write the answer');
    let attempts = 0;
    const model = makeMockModel({
      doStream: () => {
        attempts += 1;
        return Promise.resolve(
          attempts < 3
            ? streamOf(finishStop)
            : streamOf({ type: 'text-delta', textDelta: 'final answer' }, finishStop),
        );
      },
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value.outcome.kind).toBe('done');
    expect(attempts).toBe(3);

    const msgs = storage.messages.get(sid) ?? [];
    expect(msgs.length).toBe(2);
    expect(msgs[1]?.role).toBe('assistant');
    expect(JSON.stringify(msgs[1]?.parts ?? [])).toContain('final answer');

    const warnings = (storage.events.get(sid) ?? []).filter((e) => e.event.kind === 'agent.run.warning');
    expect(warnings).toHaveLength(2);
  });

  it('fails the turn after repeated empty model outputs', async () => {
    const sid = await seed(storage, 'do something');
    let attempts = 0;
    const model = makeMockModel({
      doStream: () => {
        attempts += 1;
        return Promise.resolve(streamOf(finishStop));
      },
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk() && r.value.outcome.kind === 'failed') {
      expect(r.value.outcome.reason).toBe('model_empty_output');
    } else {
      throw new Error(`expected failed outcome, got ${JSON.stringify(r)}`);
    }
    expect(attempts).toBe(3);

    const sess = storage.sessions.get(sid);
    expect(sess?.state.kind).toBe('failed');
    if (sess?.state.kind === 'failed') {
      expect(sess.state.reason).toContain('model returned an empty assistant turn 3 times');
    }
  });

  it('stream error with rate-limit message → agent.run.failed { reason: rate_limited, retryEligible: true }', async () => {
    const sid = await seed(storage, 'task');
    const model = makeMockModel({
      doStream: () =>
        Promise.resolve(
          streamOf({
            type: 'error',
            error: new Error('Anthropic API rate limit exceeded; retry after 60s'),
          }),
        ),
    });

    const r = await loopWith(model).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);
    if (r.isOk() && r.value.outcome.kind === 'failed') {
      expect(r.value.outcome.reason).toBe('rate_limited');
    } else {
      throw new Error(`expected failed outcome, got ${JSON.stringify(r)}`);
    }

    const evts = storage.events.get(sid) ?? [];
    const failed = evts.find((e) => e.event.kind === 'agent.run.failed');
    expect(failed).toBeDefined();
    if (failed?.event.kind === 'agent.run.failed') {
      expect(failed.event.payload.reason).toBe('rate_limited');
      expect(failed.event.payload.retryEligible).toBe(true);
    }

    // Original error message lands in agent_sessions.end_reason for debugging.
    const sess = storage.sessions.get(sid);
    expect(sess?.endReason).toContain('rate limit exceeded');
  });

  it('always-loaded skills are concatenated into the system prompt at session start', async () => {
    const sid = await seed(storage, 'do the thing');
    const alwaysLoaded: SkillSummary = {
      name: 'org-rules',
      description: 'always-loaded org rules',
      category: 'governance',
      disabledForModelInvocation: false,
      alwaysLoaded: true,
      source: 'org',
    };
    const stubSkillsWithAlwaysLoaded: SkillRepository = {
      list: () => Promise.resolve(ok([alwaysLoaded])),
      load: (_s, name) =>
        name === 'org-rules'
          ? Promise.resolve(
              ok({
                frontmatter: {
                  name: 'org-rules',
                  description: 'always-loaded',
                  always_loaded: true,
                },
                body: 'ALWAYS_LOADED_BODY_MARKER',
                skillDir: '/tmp',
                supportingFiles: [],
                source: 'org',
              }),
            )
          : Promise.resolve(err({ kind: 'not_found', name })),
      loadSupporting: () => Promise.resolve(ok('')),
    };

    let capturedPrompt: unknown = null;
    const model = makeMockModel({
      doStream: (args) => {
        capturedPrompt = args.prompt;
        return Promise.resolve(streamOf({ type: 'text-delta', textDelta: 'ok' }, finishStop));
      },
    });

    const deps: AgentLoopDeps = {
      storage,
      sandbox,
      memory,
      skills: stubSkillsWithAlwaysLoaded,
      model,
    };
    const r = await createAgentLoop(deps).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);

    const promptStr = JSON.stringify(capturedPrompt);
    expect(promptStr).toContain('ALWAYS_LOADED_BODY_MARKER');
    expect(promptStr).toContain('Always-loaded skills');
  });
});

describe('runTurn systemPrompt override', () => {
  it('uses deps.systemPrompt when set, instead of the bundled default', async () => {
    const storage = makeInMemoryStorage();
    const sandbox = makeStubSandbox();
    const skills = makeStubSkills();
    const memory = makeStubMemory();
    const sid = await seed(storage, 'whatever');

    let capturedPrompt: unknown = null;
    const model = makeMockModel({
      doStream: (args) => {
        capturedPrompt = args.prompt;
        return Promise.resolve(streamOf({ type: 'text-delta', textDelta: 'ok' }, finishStop));
      },
    });

    const deps: AgentLoopDeps = {
      storage,
      sandbox,
      memory,
      skills,
      model,
      systemPrompt: 'KEPLER_REPORT_AUTHORING_PROMPT_MARKER',
    };
    const r = await createAgentLoop(deps).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);

    const promptStr = JSON.stringify(capturedPrompt);
    expect(promptStr).toContain('KEPLER_REPORT_AUTHORING_PROMPT_MARKER');
    // Confirm the bundled default did NOT also leak through.
    expect(promptStr).not.toContain('You are Zuno, a general-purpose autonomous agent');
    await storage.close();
  });

  it('falls back to the bundled default when systemPrompt is omitted', async () => {
    const storage = makeInMemoryStorage();
    const sandbox = makeStubSandbox();
    const skills = makeStubSkills();
    const memory = makeStubMemory();
    const sid = await seed(storage, 'whatever');

    let capturedPrompt: unknown = null;
    const model = makeMockModel({
      doStream: (args) => {
        capturedPrompt = args.prompt;
        return Promise.resolve(streamOf({ type: 'text-delta', textDelta: 'ok' }, finishStop));
      },
    });

    const deps: AgentLoopDeps = { storage, sandbox, memory, skills, model };
    const r = await createAgentLoop(deps).runTurn({ sessionId: sid });
    expect(r.isOk()).toBe(true);

    const promptStr = JSON.stringify(capturedPrompt);
    expect(promptStr).toContain('You are Zuno, a general-purpose autonomous agent');
    await storage.close();
  });
});

describe('classifyStreamError', () => {
  it('maps rate-limit messages to rate_limited', () => {
    expect(classifyStreamError('Anthropic API rate limit exceeded')).toBe('rate_limited');
    expect(classifyStreamError('429 Too Many Requests')).toBe('rate_limited');
    expect(classifyStreamError('rate_limit_error')).toBe('rate_limited');
  });
  it('maps billing/credit messages to billing_exhausted', () => {
    expect(classifyStreamError('Your credit balance is too low')).toBe('billing_exhausted');
    expect(classifyStreamError('billing exception')).toBe('billing_exhausted');
    expect(classifyStreamError('Quota exceeded for this org')).toBe('billing_exhausted');
  });
  it('maps auth-revocation messages to auth_revoked', () => {
    expect(classifyStreamError('API key invalid or expired')).toBe('auth_revoked');
    expect(classifyStreamError('Authorization revoked')).toBe('auth_revoked');
  });
  it('maps context-overflow messages to context_overflow_unrecoverable', () => {
    expect(classifyStreamError('input exceeds maximum context length')).toBe(
      'context_overflow_unrecoverable',
    );
    expect(classifyStreamError('context window of 200000 tokens exceeded')).toBe(
      'context_overflow_unrecoverable',
    );
  });
  it('falls back to model_failed for unknown shapes', () => {
    expect(classifyStreamError('something unexpected happened')).toBe('model_failed');
    expect(classifyStreamError('')).toBe('model_failed');
  });
});
