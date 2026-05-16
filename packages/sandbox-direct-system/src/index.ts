import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { execa } from 'execa';
import { err, ok, type Result } from 'neverthrow';
import {
  newId,
  snapshotId,
  workingCopyId as brandWorkingCopyId,
  workspaceId as brandWorkspaceId,
  type WorkingCopyId,
  type WorkspaceId,
} from '@zuno-ai/shared';
import type {
  AttachWorkingCopyInput,
  ArchiveRef,
  CreateWorkingCopyInput,
  EditInput,
  EditOutput,
  ExecInput,
  ExecOutput,
  FetchInput,
  FetchOutput,
  GlobInput,
  GlobOutput,
  ProvisionedWorkingCopy,
  ProvisionedWorkspace,
  ProvisionWorkspaceInput,
  ReadInput,
  ReadOutput,
  Sandbox,
  SandboxError,
  SnapshotId,
  WriteInput,
  WriteOutput,
} from '@zuno-ai/sandbox/interface';

export interface DirectSystemSandboxConfig {
  readonly rootDir?: string;
  readonly shareRoot?: boolean;
  readonly fetchAllowlist?: readonly RegExp[];
  readonly defaultExecTimeoutMs?: number;
}

interface WorkingCopyRecord {
  readonly rootDir: string;
  readonly sharedRoot: boolean;
  readonly env: Readonly<Record<string, string>>;
}

const DEFAULT_EXEC_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_FETCH_BODY_BYTES = 4 * 1024 * 1024;

function failed(reason: string): SandboxError {
  return { kind: 'execution_failed', reason };
}

function notProvisioned(reason: string): SandboxError {
  return { kind: 'not_provisioned', reason };
}

function unavailable(reason: string): SandboxError {
  return { kind: 'unavailable', reason };
}

function unsupported(reason: string): SandboxError {
  return { kind: 'unsupported_operation', reason };
}

function isAllowed(allowlist: readonly RegExp[] | undefined, url: string): boolean {
  if (allowlist === undefined || allowlist.length === 0) return true;
  return allowlist.some((re) => re.test(url));
}

export function createDirectSystemSandbox(config: DirectSystemSandboxConfig = {}): Sandbox {
  const baseRoot = path.resolve(config.rootDir ?? process.cwd());
  const shareRoot = config.shareRoot ?? true;
  const defaultExecTimeoutMs = config.defaultExecTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
  const workingCopies = new Map<WorkingCopyId, WorkingCopyRecord>();

  return {
    async provisionWorkspace(_input: ProvisionWorkspaceInput): Promise<Result<ProvisionedWorkspace, SandboxError>> {
      await mkdir(baseRoot, { recursive: true });
      const workspaceIdValue = brandWorkspaceId(newId());
      const baseSnapshot = snapshotId(`direct-system:${baseRoot}`);
      return ok({
        workspaceId: workspaceIdValue,
        sandboxRef: baseRoot,
        baseSnapshot,
      });
    },

    async snapshot(_workspaceId: WorkspaceId): Promise<Result<SnapshotId, SandboxError>> {
      return err(unavailable('direct-system does not snapshot host state'));
    },

    async createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      const wcId = brandWorkingCopyId(newId());
      const rootDir = shareRoot
        ? baseRoot
        : path.join(baseRoot, `.zuno-working-copies/${String(input.sessionId).slice(0, 8)}`);
      await mkdir(rootDir, { recursive: true });
      workingCopies.set(wcId, {
        rootDir,
        sharedRoot: shareRoot,
        env: input.env ?? {},
      });
      return ok({
        workingCopyId: wcId,
        sandboxRef: rootDir,
      });
    },

    async attachWorkingCopy(input: AttachWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      const wcId = brandWorkingCopyId(newId());
      let rootDir: string;
      try {
        rootDir = resolveAttachedRoot(baseRoot, input.sandboxRef);
      } catch (e) {
        return err(failed(`attachWorkingCopy: ${stringifyError(e)}`));
      }
      await mkdir(rootDir, { recursive: true });
      workingCopies.set(wcId, {
        rootDir,
        sharedRoot: true,
        env: input.env ?? {},
      });
      return ok({
        workingCopyId: wcId,
        sandboxRef: rootDir,
      });
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      workingCopies.delete(id);
      if (!record.sharedRoot) {
        await rm(record.rootDir, { recursive: true, force: true });
      }
      return ok(undefined);
    },

    async pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      if (!workingCopies.has(id)) return err(notProvisioned(`unknown working copy ${id}`));
      return ok(undefined);
    },

    async resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      if (!workingCopies.has(id)) return err(notProvisioned(`unknown working copy ${id}`));
      return ok(undefined);
    },

    async archiveWorkingCopy(_id: WorkingCopyId): Promise<Result<ArchiveRef, SandboxError>> {
      return err(unsupported('direct-system cannot archive host state'));
    },

    async restoreFromArchive(_ref: ArchiveRef): Promise<Result<WorkingCopyId, SandboxError>> {
      return err(unsupported('direct-system cannot restore archived host state'));
    },

    async readFile(id: WorkingCopyId, input: ReadInput): Promise<Result<ReadOutput, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      let target: string;
      try {
        target = resolveInside(record.rootDir, input.path);
      } catch (e) {
        return err(failed(stringifyError(e)));
      }
      let content: string;
      try {
        content = await readFile(target, 'utf8');
      } catch (e) {
        return err(failed(`read ${input.path}: ${stringifyError(e)}`));
      }

      const allLines = content.length === 0 ? [] : content.split('\n');
      const offset = input.offset ?? 0;
      const limit = input.limit;
      const slice = limit === undefined ? allLines.slice(offset) : allLines.slice(offset, offset + limit);
      const slicedContent = slice.join('\n');
      return ok({
        path: input.path,
        content: slicedContent,
        truncated: limit !== undefined ? offset + limit < allLines.length : false,
        totalLines: allLines.length,
      });
    },

    async writeFile(id: WorkingCopyId, input: WriteInput): Promise<Result<WriteOutput, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      let target: string;
      try {
        target = resolveInside(record.rootDir, input.path);
        await mkdir(path.dirname(target), { recursive: true });
      } catch (e) {
        return err(failed(stringifyError(e)));
      }
      try {
        await writeFile(target, input.content, 'utf8');
      } catch (e) {
        return err(failed(`write ${input.path}: ${stringifyError(e)}`));
      }
      return ok({ path: input.path, bytesWritten: Buffer.byteLength(input.content, 'utf8') });
    },

    async editFile(id: WorkingCopyId, input: EditInput): Promise<Result<EditOutput, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      let target: string;
      try {
        target = resolveInside(record.rootDir, input.path);
      } catch (e) {
        return err(failed(stringifyError(e)));
      }
      let content: string;
      try {
        content = await readFile(target, 'utf8');
      } catch (e) {
        return err(failed(`read ${input.path}: ${stringifyError(e)}`));
      }
      const occurrences = content.split(input.oldString).length - 1;
      if (occurrences === 0) return err(failed(`oldString not found in ${input.path}`));
      if (occurrences > 1 && input.replaceAll !== true) {
        return err(failed(`oldString found ${String(occurrences)} times in ${input.path}`));
      }
      const startLine = content.slice(0, content.indexOf(input.oldString)).split('\n').length;
      const updated =
        input.replaceAll === true
          ? content.split(input.oldString).join(input.newString)
          : content.replace(input.oldString, input.newString);
      try {
        await writeFile(target, updated, 'utf8');
      } catch (e) {
        return err(failed(`write ${input.path}: ${stringifyError(e)}`));
      }
      return ok({
        path: input.path,
        occurrencesReplaced: input.replaceAll === true ? occurrences : 1,
        startLine,
      });
    },

    async glob(id: WorkingCopyId, input: GlobInput): Promise<Result<GlobOutput, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      let cwd = record.rootDir;
      try {
        cwd = input.cwd !== undefined ? resolveInside(record.rootDir, input.cwd) : record.rootDir;
      } catch (e) {
        return err(failed(stringifyError(e)));
      }
      try {
        const { stdout } = await execa(
          'rg',
          ['--files', cwd === record.rootDir ? '.' : path.relative(record.rootDir, cwd), '-g', input.pattern],
          { cwd: record.rootDir, reject: false },
        );
        const paths = stdout
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line.length > 0);
        return ok({ paths });
      } catch (e) {
        return err(failed(`glob ${input.pattern}: ${stringifyError(e)}`));
      }
    },

    async exec(id: WorkingCopyId, input: ExecInput, signal: AbortSignal): Promise<Result<ExecOutput, SandboxError>> {
      const record = workingCopies.get(id);
      if (record === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const started = Date.now();
      try {
        const result = await execa('sh', ['-lc', input.command], {
          cwd: record.rootDir,
          env: { ...process.env, ...record.env, ...(input.env ?? {}) },
          reject: false,
          timeout: input.timeoutMs ?? defaultExecTimeoutMs,
          cancelSignal: signal,
        });
        return ok({
          stdout: result.stdout,
          stderr: result.stderr,
          exitCode: result.exitCode ?? 0,
          durationMs: Date.now() - started,
          truncated: false,
        });
      } catch (e) {
        return err(failed(`exec failed: ${stringifyError(e)}`));
      }
    },

    async fetchHttp(
      id: WorkingCopyId,
      input: FetchInput,
      signal: AbortSignal,
    ): Promise<Result<FetchOutput, SandboxError>> {
      if (!workingCopies.has(id)) return err(notProvisioned(`unknown working copy ${id}`));
      if (!isAllowed(config.fetchAllowlist, input.url)) {
        return err({ kind: 'permission_denied', reason: `url not allowlisted: ${input.url}` });
      }
      let response: Response;
      try {
        response = await fetch(input.url, {
          method: input.method ?? 'GET',
          signal,
          ...(input.headers !== undefined ? { headers: input.headers } : {}),
          ...(input.body !== undefined ? { body: input.body } : {}),
        });
      } catch (e) {
        return err(failed(`fetch failed: ${stringifyError(e)}`));
      }
      const raw = await response.text();
      const truncatedBuffer = Buffer.from(raw, 'utf8');
      const truncated = truncatedBuffer.byteLength > MAX_FETCH_BODY_BYTES;
      const body = truncated ? truncatedBuffer.subarray(0, MAX_FETCH_BODY_BYTES).toString('utf8') : raw;
      const headers: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        headers[key] = value;
      });
      return ok({
        status: response.status,
        headers,
        body,
        truncated,
      });
    },

    async health(): Promise<Result<{ readonly ok: true } | { readonly ok: false; readonly reason: string }, SandboxError>> {
      try {
        const rootStat = await stat(baseRoot);
        if (!rootStat.isDirectory()) {
          return ok({ ok: false, reason: `${baseRoot} is not a directory` });
        }
        return ok({ ok: true });
      } catch (e) {
        return ok({ ok: false, reason: stringifyError(e) });
      }
    },
  };
}

function resolveInside(rootDir: string, inputPath: string): string {
  const candidate = path.resolve(rootDir, inputPath);
  const relative = path.relative(rootDir, candidate);
  if (relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw new Error(`path escapes root: ${inputPath}`);
  }
  return candidate;
}

function resolveAttachedRoot(baseRoot: string, sandboxRef: string): string {
  const candidate = path.isAbsolute(sandboxRef)
    ? path.resolve(sandboxRef)
    : path.resolve(baseRoot, sandboxRef);
  const relative = path.relative(baseRoot, candidate);
  if (relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw new Error(`attached sandboxRef escapes configured root: ${sandboxRef}`);
  }
  return candidate;
}

function stringifyError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
