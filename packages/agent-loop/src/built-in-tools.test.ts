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
} from '@zuno/shared';
import { FetchOutput, GlobOutput, WriteOutput } from '@zuno/sandbox/interface';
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
} from '@zuno/sandbox/interface';
import { LoadSkillOutput } from './built-in-tools.js';
import type { LoadedSkill, SkillSummary } from '@zuno/shared';
import type { SkillError, SkillRepository } from '@zuno/skills/interface';
import type { Result } from 'neverthrow';
import { createBuiltinTools, dispatchTool } from './built-in-tools.js';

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
    destroyWorkingCopy: () => Promise.resolve(ok(undefined)),
    pauseWorkingCopy: () => Promise.resolve(ok(undefined)),
    resumeWorkingCopy: () => Promise.resolve(ok(undefined)),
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
  it('exposes exactly seven tools with the expected names', () => {
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills());
    expect(tools.length).toBe(7);
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['bash', 'edit', 'fetch', 'glob', 'load_skill', 'read', 'write'].sort(),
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
    );
    const result = await findTool(tools, 'read').execute({ path: 'foo.txt' }, ctx());
    expect(result.isOk()).toBe(true);
    if (result.isOk()) expect(result.value).toMatchObject({ content: 'hello' });
  });

  it('read: surfaces sandbox errors as ToolError with retryable hint', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        readFile: () => Promise.resolve(err({ kind: 'unavailable', reason: 'docker daemon down' })),
      }),
      makeMockSkills(),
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
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills());
    for (const name of ['read', 'write', 'edit', 'bash', 'fetch', 'glob']) {
      const tool = findTool(tools, name);
      const sample =
        name === 'read'
          ? { path: 'foo' }
          : name === 'write'
            ? { path: 'foo', content: 'x' }
            : name === 'edit'
              ? { path: 'foo', oldString: 'a', newString: 'b' }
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
    );
    const r = await findTool(tools, 'write').execute({ path: 'a.txt', content: 'hello' }, ctx());
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(WriteOutput.parse(r.value).bytesWritten).toBe(5);
  });

  it('edit: delegates and reports occurrencesReplaced', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        editFile: (_id, input) =>
          Promise.resolve(ok({ path: input.path, occurrencesReplaced: 1 })),
      }),
      makeMockSkills(),
    );
    const r = await findTool(tools, 'edit').execute(
      { path: 'a.txt', oldString: 'foo', newString: 'bar' },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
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
    );
    const ac = new AbortController();
    const c: ToolContext = { ...ctx(), signal: ac.signal };
    const r = await findTool(tools, 'bash').execute({ command: 'echo hello' }, c);
    expect(r.isOk()).toBe(true);
    expect(receivedSignal).toBe(ac.signal);
  });

  it('bash: timeout error is surfaced as retryable=true ToolError', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        exec: () => Promise.resolve(err({ kind: 'timeout', reason: 'sleep 30 timed out' })),
      }),
      makeMockSkills(),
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
    );
    const r = await findTool(tools, 'fetch').execute(
      { url: 'https://example.com/ping' },
      ctx(),
    );
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(FetchOutput.parse(r.value).status).toBe(200);
  });

  it('glob: returns paths', async () => {
    const tools = createBuiltinTools(
      makeMockSandbox({
        glob: () => Promise.resolve(ok({ paths: ['a.ts', 'b.ts'] })),
      }),
      makeMockSkills(),
    );
    const r = await findTool(tools, 'glob').execute({ pattern: '*.ts' }, ctx());
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(GlobOutput.parse(r.value).paths).toEqual(['a.ts', 'b.ts']);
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
    const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills());
    const r = await findTool(tools, 'load_skill').execute({ name: 'nope' }, ctx());
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.toolName).toBe('load_skill');
  });

  describe('dispatchTool', () => {
    it('returns unknown tool error on missing tool', async () => {
      const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills());
      const out = await dispatchTool(tools, 'no-such-tool', {}, ctx());
      expect(out.result.isErr()).toBe(true);
      if (out.result.isErr()) expect(out.result.error.reason).toContain('unknown tool');
    });

    it('returns input validation error on bad input', async () => {
      const tools = createBuiltinTools(makeMockSandbox(), makeMockSkills());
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
      );
      const out = await dispatchTool(tools, 'read', { path: 'foo.txt' }, ctx());
      expect(out.result.isOk()).toBe(true);
    });
  });
});
