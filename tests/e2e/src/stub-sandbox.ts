import { ok, err, type Result } from 'neverthrow';
import { readFile as fsReadFile, writeFile as fsWriteFile, readdir, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join, relative, dirname } from 'node:path';
import {
  workingCopyId as brandWorkingCopyId,
  snapshotId as brandSnapshotId,
  workspaceId as brandWorkspaceId,
} from '@zuno-ai/shared';
import type {
  AttachWorkingCopyInput,
  Sandbox,
  SandboxError,
  ProvisionWorkspaceInput,
  ProvisionedWorkspace,
  ProvisionedWorkingCopy,
  CreateWorkingCopyInput,
  ReadInput,
  ReadOutput,
  WriteInput,
  WriteOutput,
  EditInput,
  EditOutput,
  GlobInput,
  GlobOutput,
  ExecInput,
  ExecOutput,
  FetchInput,
  FetchOutput,
} from '@zuno-ai/sandbox/interface';

/**
 * In-process stub sandbox backed by a real working directory. M1 e2e uses
 * this in place of the real Docker sandbox so tests run without a daemon.
 * `exec` runs the supplied command via spawnSync with the workspace as cwd
 * so the agent observes real test pass/fail signal.
 */
export interface StubSandboxConfig {
  readonly workspaceRoot: string;
}

export function createStubSandbox(cfg: StubSandboxConfig): Sandbox {
  const root = cfg.workspaceRoot;
  return {
    provisionWorkspace: async (
      _input: ProvisionWorkspaceInput,
    ): Promise<Result<ProvisionedWorkspace, SandboxError>> => {
      return ok({
        workspaceId: brandWorkspaceId('00000000-0000-7000-8000-000000000010'),
        sandboxRef: root,
        baseSnapshot: brandSnapshotId('snap-base'),
      });
    },
    snapshot: async (): Promise<Result<ReturnType<typeof brandSnapshotId>, SandboxError>> => {
      return ok(brandSnapshotId('snap-live'));
    },
    createWorkingCopy: async (
      _input: CreateWorkingCopyInput,
    ): Promise<Result<ProvisionedWorkingCopy, SandboxError>> => {
      return ok({
        workingCopyId: brandWorkingCopyId('00000000-0000-7000-8000-000000000020'),
        sandboxRef: root,
      });
    },
    attachWorkingCopy: async (
      _input: AttachWorkingCopyInput,
    ): Promise<Result<ProvisionedWorkingCopy, SandboxError>> => {
      return ok({
        workingCopyId: brandWorkingCopyId('00000000-0000-7000-8000-000000000020'),
        sandboxRef: root,
      });
    },
    pauseWorkingCopy: async () => ok(undefined),
    resumeWorkingCopy: async () => ok(undefined),
    destroyWorkingCopy: async () => ok(undefined),
    archiveWorkingCopy: async () =>
      err({ kind: 'unsupported_operation', reason: 'stub sandbox' } as const),
    restoreFromArchive: async () =>
      err({ kind: 'unsupported_operation', reason: 'stub sandbox' } as const),

    readFile: async (
      _id,
      input: ReadInput,
    ): Promise<Result<ReadOutput, SandboxError>> => {
      try {
        const abs = resolveInside(root, input.path);
        const content = await fsReadFile(abs, 'utf8');
        return ok({
          path: input.path,
          content,
          truncated: false,
          totalLines: content.split('\n').length,
        });
      } catch (e) {
        return err({ kind: 'execution_failed', reason: String(e) });
      }
    },
    writeFile: async (
      _id,
      input: WriteInput,
    ): Promise<Result<WriteOutput, SandboxError>> => {
      try {
        const abs = resolveInside(root, input.path);
        await mkdir(dirname(abs), { recursive: true });
        await fsWriteFile(abs, input.content, 'utf8');
        return ok({ path: input.path, bytesWritten: Buffer.byteLength(input.content, 'utf8') });
      } catch (e) {
        return err({ kind: 'execution_failed', reason: String(e) });
      }
    },
    editFile: async (
      _id,
      input: EditInput,
    ): Promise<Result<EditOutput, SandboxError>> => {
      try {
        const abs = resolveInside(root, input.path);
        const before = await fsReadFile(abs, 'utf8');
        if (!before.includes(input.oldString)) {
          return err({ kind: 'execution_failed', reason: 'no match for oldString' });
        }
        const occurrences = before.split(input.oldString).length - 1;
        if (occurrences > 1 && input.replaceAll !== true) {
          return err({ kind: 'execution_failed', reason: 'multiple matches; pass replaceAll' });
        }
        const after = input.replaceAll === true
          ? before.split(input.oldString).join(input.newString)
          : before.replace(input.oldString, input.newString);
        await fsWriteFile(abs, after, 'utf8');
        return ok({ path: input.path, occurrencesReplaced: occurrences });
      } catch (e) {
        return err({ kind: 'execution_failed', reason: String(e) });
      }
    },
    glob: async (
      _id,
      input: GlobInput,
    ): Promise<Result<GlobOutput, SandboxError>> => {
      try {
        const all = await listAll(root);
        const re = globToRegExp(input.pattern);
        return ok({ paths: all.filter((p) => re.test(p)) });
      } catch (e) {
        return err({ kind: 'execution_failed', reason: String(e) });
      }
    },
    exec: async (
      _id,
      input: ExecInput,
      _signal: AbortSignal,
    ): Promise<Result<ExecOutput, SandboxError>> => {
      const start = Date.now();
      const r = spawnSync('sh', ['-c', input.command], {
        cwd: root,
        encoding: 'utf8',
        timeout: input.timeoutMs ?? 30_000,
        ...(input.env !== undefined ? { env: { ...process.env, ...input.env } } : {}),
      });
      return ok({
        stdout: r.stdout,
        stderr: r.stderr,
        exitCode: typeof r.status === 'number' ? r.status : 1,
        durationMs: Date.now() - start,
        truncated: false,
      });
    },
    fetchHttp: async (
      _id,
      _input: FetchInput,
      _signal: AbortSignal,
    ): Promise<Result<FetchOutput, SandboxError>> => {
      return err({ kind: 'unavailable', reason: 'fetchHttp not stubbed in e2e' });
    },
    health: async () => ok({ ok: true } as const),
  };
}

function resolveInside(root: string, p: string): string {
  const abs = join(root, p);
  const rel = relative(root, abs);
  if (rel.startsWith('..')) throw new Error(`path escapes root: ${p}`);
  return abs;
}

async function listAll(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
      } else {
        out.push(relative(root, full));
      }
    }
  }
  await walk(root);
  return out;
}

function globToRegExp(pattern: string): RegExp {
  let re = '';
  let i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        re += '.*';
        i += 2;
      } else {
        re += '[^/]*';
        i += 1;
      }
    } else if (c === '?') {
      re += '[^/]';
      i += 1;
    } else if (c === '.') {
      re += '\\.';
      i += 1;
    } else {
      re += c ?? '';
      i += 1;
    }
  }
  return new RegExp(`^${re}$`);
}
