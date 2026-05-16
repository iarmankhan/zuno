import { err, ok } from 'neverthrow';
import { describe, expect, it } from 'vitest';
import {
  orgId,
  sessionId,
  snapshotId,
  userId,
  workingCopyId,
  workspaceId,
  type Tool,
  type ToolContext,
} from '@zuno-ai/shared';
import { FetchOutput, GlobOutput, WriteOutput } from '@zuno-ai/sandbox/interface';
import type {
  EditInput as EditInputType,
  EditOutput as EditOutputType,
  ExecInput as ExecInputType,
  ExecOutput as ExecOutputType,
  FetchInput as FetchInputType,
  FetchOutput as FetchOutputType,
  GlobInput as GlobInputType,
  GlobOutput as GlobOutputType,
  ProvisionedWorkingCopy,
  ProvisionedWorkspace,
  ReadInput as ReadInputType,
  ReadOutput as ReadOutputType,
  Sandbox,
  SandboxError,
  WriteInput as WriteInputType,
  WriteOutput as WriteOutputType,
} from '@zuno-ai/sandbox/interface';
import { LoadSkillOutput } from './built-in-tools.js';
import type { LoadedSkill, SkillSummary } from '@zuno-ai/shared';
import type { SkillError, SkillRepository } from '@zuno-ai/skills/interface';
import type { Result } from 'neverthrow';
import type { Storage } from '@zuno-ai/storage/interface';
import { createBuiltinTools, dispatchTool } from './built-in-tools.js';

function makeStubStorage(): Storage {
  // delegate_task is the only built-in tool that touches Storage; tests in
  // this file don't call it. Throw-on-use stub for every method.
  const reject = <T>(m: string) => (): Promise<T> => Promise.reject(new Error(`storage.${m} not stubbed`));
  return {
    createSession: reject('createSession'),
    getSession: reject('getSession'),
    listSessionsForUser: reject('listSessionsForUser'),
    updateSessionState: reject('updateSessionState'),
    setSessionIterations: reject('setSessionIterations'),
    setSessionWorkspace: reject('setSessionWorkspace'),
    setHeartbeat: reject('setHeartbeat'),
    reapStaleSessions: reject('reapStaleSessions'),
    appendMessage: reject('appendMessage'),
    updateMessageParts: reject('updateMessageParts'),
    getMessages: reject('getMessages'),
    createTask: reject('createTask'),
    getTask: reject('getTask'),
    listChildTasks: reject('listChildTasks'),
    findTaskByChildSession: reject('findTaskByChildSession'),
    updateTaskStatus: reject('updateTaskStatus'),
    completeTask: reject('completeTask'),
    appendEvent: reject('appendEvent'),
    getEvents: reject('getEvents'),
    subscribeEvents: () => ({
      [Symbol.asyncIterator]() {
        return { next: () => Promise.resolve({ value: undefined, done: true as const }) };
      },
    }),
    createSchedule: reject('createSchedule'),
    getSchedule: reject('getSchedule'),
    listDueSchedules: reject('listDueSchedules'),
    markScheduleFired: reject('markScheduleFired'),
    pauseSchedule: reject('pauseSchedule'),
    upsertWorkspace: reject('upsertWorkspace'),
    getWorkspace: reject('getWorkspace'),
    createWorkingCopy: reject('createWorkingCopy'),
    destroyWorkingCopy: reject('destroyWorkingCopy'),
    listOrgMemory: reject('listOrgMemory'),
    listUserMemory: reject('listUserMemory'),
    appendMemory: reject('appendMemory'),
    removeMemory: reject('removeMemory'),
    appendMemoryDraft: reject('appendMemoryDraft'),
    listMemoryDrafts: reject('listMemoryDrafts'),
    promoteMemoryDraft: reject('promoteMemoryDraft'),
    setOrgSecret: reject('setOrgSecret'),
    getOrgSecrets: reject('getOrgSecrets'),
    listOrgSecretNames: reject('listOrgSecretNames'),
    removeOrgSecret: reject('removeOrgSecret'),
    incrementMemoryHits: reject('incrementMemoryHits'),
    mapThread: reject('mapThread'),
    getSessionForThread: reject('getSessionForThread'),
    setWorkspaceState: reject('setWorkspaceState'),
    touchActivity: reject('touchActivity'),
    listSessionsByWorkspaceState: reject('listSessionsByWorkspaceState'),
    transaction: reject('transaction'),
    close: () => Promise.resolve(),
  };
}

const ORG = orgId('00000000-0000-7000-8000-000000000001');
const USER = userId('00000000-0000-7000-8000-000000000002');
const SESSION = sessionId('00000000-0000-7000-8000-000000000003');
const WC = workingCopyId('00000000-0000-7000-8000-000000000004');

function ctx(): ToolContext {
  return {
    orgId: ORG,
    sessionId: SESSION,
    actor: { kind: 'user', userId: USER },
    workingCopyId: WC,
    signal: new AbortController().signal,
    toolCallId: 'tc_test',
  };
}

function ctxNoWorkingCopy(): ToolContext {
  return { ...ctx(), workingCopyId: null };
}

interface MockSandboxOverrides {
  readFile?: (id: unknown, input: ReadInputType) => Promise<Result<ReadOutputType, SandboxError>>;
  writeFile?: (id: unknown, input: WriteInputType) => Promise<Result<WriteOutputType, SandboxError>>;
  editFile?: (id: unknown, input: EditInputType) => Promise<Result<EditOutputType, SandboxError>>;
  glob?: (id: unknown, input: GlobInputType) => Promise<Result<GlobOutputType, SandboxError>>;
  exec?: (
    id: unknown,
    input: ExecInputType,
    signal: AbortSignal,
  ) => Promise<Result<ExecOutputType, SandboxError>>;
  fetchHttp?: (
    id: unknown,
    input: FetchInputType,
    signal: AbortSignal,
  ) => Promise<Result<FetchOutputType, SandboxError>>;
}

function unavailable(name: string): SandboxError {
  return { kind: 'unavailable', reason: `mock ${name} not configured` };
}

function makeMockSandbox(overrides: MockSandboxOverrides = {}): Sandbox {
  const notImpl = (name: string) => () => Promise.resolve(err(unavailable(name)));
  const fakeWorkspace: ProvisionedWorkspace = {
    workspaceId: workspaceId('00000000-0000-7000-8000-000000000005'),
    sandboxRef: 'mock',
    baseSnapshot: snapshotId('mock'),
  };
  const fakeWC: ProvisionedWorkingCopy = { workingCopyId: WC, sandboxRef: 'mock' };
  return {
    provisionWorkspace: () => Promise.resolve(ok(fakeWorkspace)),
    snapshot: () => Promise.resolve(ok(snapshotId('mock'))),
    createWorkingCopy: () => Promise.resolve(ok(fakeWC)),
    attachWorkingCopy: () => Promise.resolve(ok(fakeWC)),
    destroyWorkingCopy: () => Promise.resolve(ok(undefined)),
    pauseWorkingCopy: () => Promise.resolve(ok(undefined)),
    resumeWorkingCopy: () => Promise.resolve(ok(undefined)),
    archiveWorkingCopy: () =>
      Promise.resolve(err({ kind: 'unsupported_operation', reason: 'stub' } as const)),
    restoreFromArchive: () =>
      Promise.resolve(err({ kind: 'unsupported_operation', reason: 'stub' } as const)),
    readFile: overrides.readFile ?? notImpl('readFile'),
    writeFile: overrides.writeFile ?? notImpl('writeFile'),
    editFile: overrides.editFile ?? notImpl('editFile'),
    glob: overrides.glob ?? notImpl('glob'),
    exec: overrides.exec ?? notImpl('exec'),
    fetchHttp: overrides.fetchHttp ?? notImpl('fetchHttp'),
    health: () => Promise.resolve(ok({ ok: true } as const)),
  };
}

function makeMockSkills(overrides: {
  load?: (scope: unknown, name: string) => Promise<Result<LoadedSkill, SkillError>>;
} = {}): SkillRepository {
  const empty: readonly SkillSummary[] = [];
  return {
    list: () => Promise.resolve(ok(empty)),
    load:
      overrides.load ??
      ((_scope, name) => {
        const e: SkillError = { kind: 'not_found', name };
        return Promise.resolve(err(e));
      }),
    loadSupporting: () => Promise.resolve(ok('')),
  };
}

function findTool(tools: readonly Tool[], name: string): Tool {
  const t = tools.find((x) => x.name === name);
  if (t === undefined) throw new Error(`tool ${name} not found`);
  return t;
}

describe('built-in tools', () => {
  it('exposes the expected built-in tools', () => {
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
    expect(tools.length).toBe(10);
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'bash',
        'delegate_task',
        'edit',
        'fetch',
        'glob',
        'grep',
        'load_skill',
        'read',
        'todo_write',
        'write',
      ].sort(),
    );
  });

  it('read: delegates to sandbox.readFile', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: (_id, input) =>
          Promise.resolve(
            ok({
              path: input.path,
              content: 'hello',
              truncated: false,
              totalLines: 1,
            }),
          ),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const result = await findTool(tools, 'read').execute({ path: 'foo.txt' }, ctx());
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value).toMatchObject({
        content: '1: hello',
        startLine: 1,
        endLine: 1,
      });
    }
  });

  it('read: surfaces sandbox errors as ToolError with retryable hint', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: () => Promise.resolve(err({ kind: 'unavailable', reason: 'docker daemon down' })),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const result = await findTool(tools, 'read').execute({ path: 'foo.txt' }, ctx());
    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe('tool_failed');
      expect(result.error.toolName).toBe('read');
      expect(result.error.retryable).toBe(true);
    }
  });

  it('every sandbox-backed tool errors no_working_copy when ctx.workingCopyId is null', async () => {
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
    for (const name of ['read', 'write', 'edit', 'grep', 'bash', 'fetch', 'glob']) {
      const tool = findTool(tools, name);
      const sample =
        name === 'read'
          ? { path: 'foo' }
          : name === 'write'
            ? { path: 'foo', content: 'x' }
            : name === 'edit'
              ? { path: 'foo', oldString: 'a', newString: 'b', startLine: 1 }
              : name === 'grep'
                ? { pattern: 'hello' }
              : name === 'bash'
                ? { command: 'echo' }
                : name === 'fetch'
                  ? { url: 'https://example.com/' }
                  : { pattern: '*' };
      const r = await tool.execute(sample, ctxNoWorkingCopy());
      expect(r.isErr()).toBe(true);
      if (r.isErr()) {
        expect(r.error.toolName).toBe(name);
        expect(r.error.reason).toContain('no working copy');
      }
    }
  });

  it('write: delegates with bytesWritten', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        writeFile: (_id, input) =>
          Promise.resolve(ok({ path: input.path, bytesWritten: input.content.length })),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'write').execute({ path: 'a.txt', content: 'hello' }, ctx());
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(WriteOutput.parse(r.value).bytesWritten).toBe(5);
  });

  it('edit: replaces a unique match and reports occurrencesReplaced', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: () =>
          Promise.resolve(
            ok({
              path: 'a.txt',
              content: 'foo\nbar\n',
              truncated: false,
              totalLines: 2,
            }),
          ),
        writeFile: (_id, input) =>
          Promise.resolve(ok({ path: input.path, bytesWritten: input.content.length })),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'edit').execute(
      { path: 'a.txt', oldString: 'foo', newString: 'bar' },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value).toMatchObject({ occurrencesReplaced: 1 });
  });

  it('bash: passes signal through and propagates output', async () => {
    let receivedSignal: AbortSignal | null = null;
    const tools = createBuiltinTools(
      makeMockSandbox({
        exec: (_id, _input, signal) => {
          receivedSignal = signal;
          return Promise.resolve(
            ok({
              stdout: 'hello\n',
              stderr: '',
              exitCode: 0,
              durationMs: 12,
              truncated: false,
            }),
          );
        },
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const ac = new AbortController();
    const c: ToolContext = { ...ctx(), signal: ac.signal };
    const r = await findTool(tools, 'bash').execute({ command: 'echo hello' }, c);
    expect(r.isOk()).toBe(true);
    expect(receivedSignal).toBe(ac.signal);
  });

  it('edit: rewrites the file and returns a computed startLine', async () => {
    const writes: Array<{ path: string; content: string }> = [];
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: () =>
          Promise.resolve(
            ok({
              path: 'a.txt',
              content: 'one\ntwo\nthree',
              truncated: false,
              totalLines: 3,
            }),
          ),
        writeFile: (_id, input) => {
          writes.push({ path: input.path, content: input.content });
          return Promise.resolve(ok({ path: input.path, bytesWritten: input.content.length }));
        },
      }),
      makeMockSkills(),
      makeStubStorage(),
    );

    const r = await findTool(tools, 'edit').execute(
      { path: 'a.txt', oldString: 'two', newString: 'TWO', startLine: 2 },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
    expect(writes).toEqual([{ path: 'a.txt', content: 'one\nTWO\nthree' }]);
    if (r.isOk()) expect(r.value).toMatchObject({ occurrencesReplaced: 1, startLine: 2 });
  });

  it('edit: returns an actionable error when oldString is missing', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: () =>
          Promise.resolve(
            ok({
              path: 'a.txt',
              content: 'one\ntwo\nthree',
              truncated: false,
              totalLines: 3,
            }),
          ),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );

    const r = await findTool(tools, 'edit').execute(
      { path: 'a.txt', oldString: 'four', newString: 'FOUR', startLine: 2 },
      ctx(),
    );
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.reason).toContain('No exact match found near line 2');
  });

  it('bash: timeout error is surfaced as retryable=true ToolError', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        exec: () => Promise.resolve(err({ kind: 'timeout', reason: 'sleep 30 timed out' })),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'bash').execute({ command: 'sleep 30' }, ctx());
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.retryable).toBe(true);
  });

  it('fetch: passes through to sandbox.fetchHttp', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        fetchHttp: () =>
          Promise.resolve(
            ok({ status: 200, headers: { 'content-type': 'text/plain' }, body: 'pong', truncated: false }),
          ),
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'fetch').execute(
      { url: 'https://example.com/ping' },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(FetchOutput.parse(r.value).status).toBe(200);
  });

  it('glob: returns paths', async () => {
    const seen: GlobInputType[] = [];
    const tools = createBuiltinTools(
      makeMockSandbox({
        glob: (_id, input) => {
          seen.push(input);
          return Promise.resolve(ok({ paths: ['a.ts', 'b.ts'] }));
        },
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'glob').execute({ pattern: '/workspace/**/*.ts' }, ctx());
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(GlobOutput.parse(r.value).paths).toEqual(['a.ts', 'b.ts']);
    expect(seen).toEqual([{ pattern: '**/*.ts' }]);
  });

  it('grep: runs ripgrep via sandbox.exec and returns stdout', async () => {
    const seen: ExecInputType[] = [];
    const tools = createBuiltinTools(
      makeMockSandbox({
        exec: (_id, input) => {
          seen.push(input);
          return Promise.resolve(
            ok({
              stdout: 'src/a.ts:4:hello world\n',
              stderr: '',
              exitCode: 0,
              durationMs: 5,
              truncated: false,
            }),
          );
        },
      }),
      makeMockSkills(),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'grep').execute({ pattern: 'hello', glob: '*.ts' }, ctx());
    expect(r.isOk()).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.command).toContain('rg');
    if (r.isOk()) expect(JSON.stringify(r.value)).toContain('src/a.ts:4:hello world');
  });

  it('todo_write: returns the replaced todo list summary', async () => {
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
    const r = await findTool(tools, 'todo_write').execute(
      {
        items: [
          { content: 'inspect repo', status: 'completed' },
          { content: 'fix evals', status: 'in_progress' },
        ],
      },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(JSON.stringify(r.value)).toContain('[in_progress] fix evals');
  });

  it('load_skill: delegates and reshapes the LoadedSkill into the tool output', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox(),
      makeMockSkills({
        load: (_scope, name) => {
          const loaded: LoadedSkill = {
            frontmatter: { name, description: 'desc' },
            body: '# hello',
            skillDir: '/skills/' + name,
            supportingFiles: ['scripts/run.sh'],
            source: 'org',
          };
          return Promise.resolve(ok(loaded));
        },
      }),
      makeStubStorage(),
    );
    const r = await findTool(tools, 'load_skill').execute({ name: 'git' }, ctx());
    expect(r.isOk()).toBe(true);
    if (r.isOk()) {
      const out = LoadSkillOutput.parse(r.value);
      expect(out.name).toBe('git');
      expect(out.body).toContain('hello');
      expect(out.supportingFiles).toEqual(['scripts/run.sh']);
    }
  });

  it('load_skill: not_found surfaces as tool_failed', async () => {
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
    const r = await findTool(tools, 'load_skill').execute({ name: 'nope' }, ctx());
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.toolName).toBe('load_skill');
  });

  describe('dispatchTool', () => {
    it('returns unknown tool error on missing tool', async () => {
      const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
      const out = await dispatchTool(tools, 'no-such-tool', {}, ctx());
      expect(out.result.isErr()).toBe(true);
      if (out.result.isErr()) expect(out.result.error.reason).toContain('unknown tool');
    });

    it('returns input validation error on bad input', async () => {
      const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills(), makeStubStorage());
      const out = await dispatchTool(tools, 'read', { path: '' }, ctx());
      expect(out.result.isErr()).toBe(true);
      if (out.result.isErr()) {
        expect(out.result.error.reason).toContain('input validation failed');
        expect(out.result.error.retryable).toBe(false);
      }
    });

    it('runs the tool when input is valid', async () => {
      const tools = createBuiltinTools(
        makeMockSandbox({
          readFile: () =>
            Promise.resolve(ok({ path: 'foo.txt', content: 'x', truncated: false, totalLines: 1 })),
        }),
        makeMockSkills(),
        makeStubStorage(),
      );
      const out = await dispatchTool(tools, 'read', { path: 'foo.txt' }, ctx());
      expect(out.result.isOk()).toBe(true);
    });
  });
});
