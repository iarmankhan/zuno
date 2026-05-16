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
import { dockerExec, dockerInfo, runDocker, shellQuote } from './docker.js';

export interface DockerSandboxConfig {
  readonly baseImage?: string;
  readonly fetchAllowlist?: readonly RegExp[];
  readonly defaultExecTimeoutMs?: number;
}

const DEFAULT_BASE_IMAGE = 'node:22-bookworm';
const DEFAULT_EXEC_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_FETCH_BODY_BYTES = 4 * 1024 * 1024;
const WORK_DIR = '/workspace';

function failed(reason: string): SandboxError {
  return { kind: 'execution_failed', reason };
}

function notProvisioned(reason: string): SandboxError {
  return { kind: 'not_provisioned', reason };
}

function unavailable(reason: string): SandboxError {
  return { kind: 'unavailable', reason };
}

function toContainerName(id: WorkingCopyId): string {
  return `zuno-wc-${id.slice(0, 16)}`;
}

function toVolumeName(id: WorkingCopyId): string {
  return `zuno-vol-${id.slice(0, 16)}`;
}

function isAllowed(allowlist: readonly RegExp[] | undefined, url: string): boolean {
  if (allowlist === undefined || allowlist.length === 0) return true;
  return allowlist.some((re) => re.test(url));
}

interface ContainerRecord {
  readonly containerName: string;
  readonly volumeName: string;
  readonly snapshotRef: string;
  readonly branchName: string;
}

export function createDockerSandbox(config: DockerSandboxConfig = {}): Sandbox {
  const baseImage = config.baseImage ?? DEFAULT_BASE_IMAGE;
  const defaultExecTimeoutMs = config.defaultExecTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
  const containers = new Map<WorkingCopyId, ContainerRecord>();

  async function ensureBaseImage(ref: string): Promise<Result<void, SandboxError>> {
    const r = await runDocker(['image', 'inspect', ref], { timeoutMs: 30_000 });
    if (r.exitCode === 0) return ok(undefined);
    const pull = await runDocker(['pull', ref], { timeoutMs: 600_000 });
    if (pull.exitCode !== 0) return err(unavailable(`pull ${ref} failed: ${pull.stderr}`));
    return ok(undefined);
  }

  return {
    async provisionWorkspace(input: ProvisionWorkspaceInput): Promise<Result<ProvisionedWorkspace, SandboxError>> {
      // The base snapshot is the configured base image with tooling (git,
      // curl, jq, ripgrep) preinstalled. Cloning is the agent's job — the
      // harness does not know what git is. `input.baseImage` overrides the
      // driver default; otherwise this is a no-op + tag.
      const ref = input.baseImage ?? baseImage;
      const baseReady = await ensureBaseImage(ref);
      if (baseReady.isErr()) return err(baseReady.error);

      const workspaceIdValue = brandWorkspaceId(newId());
      const snapshot = snapshotId(ref);
      return ok({ workspaceId: workspaceIdValue, sandboxRef: ref, baseSnapshot: snapshot });
    },

    async snapshot(workspaceId: WorkspaceId): Promise<Result<SnapshotId, SandboxError>> {
      // For M1, snapshot operates on the named base ref bound to the workspace.
      // The workspaceId is opaque to the sandbox layer; the caller (Storage)
      // tracks workspaceId → sandboxRef. The runtime snapshot of a working copy
      // is implicitly the base snapshot tag for now.
      void workspaceId;
      return err(unavailable('snapshot of a live working copy is M2 (use provisionWorkspace base for now)'));
    },

    async createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      // The working copy starts as an empty `/workspace` inside a container
      // running the base image. The agent's first `bash` calls populate it
      // (typically `git clone <prompt-supplied-url>`). Env vars from
      // `input.env` (sourced from org_secrets + SANDBOX_ENV_PASSTHROUGH per
      // #47) are injected via `docker run -e`. The harness does not inspect
      // them.
      const snapshot = input.fromSnapshot ?? snapshotId(baseImage);
      const wcId = brandWorkingCopyId(newId());
      const containerName = toContainerName(wcId);
      const volumeName = toVolumeName(wcId);

      const envFlags: string[] = [];
      if (input.env !== undefined) {
        for (const [key, value] of Object.entries(input.env)) {
          envFlags.push('-e', `${key}=${value}`);
        }
      }

      const run = await runDocker(
        [
          'run',
          '-d',
          '--name',
          containerName,
          '-v',
          `${volumeName}:/workspace`,
          ...envFlags,
          '-w',
          '/workspace',
          snapshot,
          'sh',
          '-c',
          'mkdir -p /workspace && tail -f /dev/null',
        ],
        { timeoutMs: 60_000 },
      );
      if (run.exitCode !== 0) {
        return err(failed(`docker run failed: ${run.stderr}`));
      }

      containers.set(wcId, {
        containerName,
        volumeName,
        snapshotRef: snapshot,
        branchName: input.branchName,
      });
      return ok({ workingCopyId: wcId, sandboxRef: containerName });
    },

    async attachWorkingCopy(_input: AttachWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      return err({
        kind: 'unsupported_operation',
        reason: 'local-docker cannot attach to an externally managed execution target',
      });
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      await runDocker(['rm', '-f', rec.containerName], { timeoutMs: 30_000 });
      await runDocker(['volume', 'rm', '-f', rec.volumeName], { timeoutMs: 15_000 });
      containers.delete(id);
      return ok(undefined);
    },

    async pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const r = await runDocker(['stop', rec.containerName], { timeoutMs: 30_000 });
      if (r.exitCode !== 0) return err(failed(`stop failed: ${r.stderr}`));
      return ok(undefined);
    },

    async resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const r = await runDocker(['start', rec.containerName], { timeoutMs: 30_000 });
      if (r.exitCode !== 0) return err(failed(`start failed: ${r.stderr}`));
      return ok(undefined);
    },

    async archiveWorkingCopy(_id: WorkingCopyId): Promise<Result<ArchiveRef, SandboxError>> {
      // local-docker has no archive primitive — `docker commit` would
      // produce an image, but we don't have a registry to push it to,
      // and the lifecycle janitor (#51) handles unsupported_operation
      // by collapsing paused → archived → destroyed into paused →
      // destroyed. Dev-only adapter; production runs Daytona.
      void _id;
      return err({
        kind: 'unsupported_operation',
        reason:
          'local-docker has no archive primitive; lifecycle janitor will destroy on the archive timeout instead',
      });
    },

    async restoreFromArchive(_ref: ArchiveRef): Promise<Result<WorkingCopyId, SandboxError>> {
      // Mirrors archiveWorkingCopy — there's no archive to restore.
      void _ref;
      return err({
        kind: 'unsupported_operation',
        reason: 'local-docker cannot restore from archive (no archive primitive)',
      });
    },

    async readFile(id: WorkingCopyId, input: ReadInput): Promise<Result<ReadOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const path = resolveInside(input.path);
      const totalR = await dockerExec(
        rec.containerName,
        `wc -l < ${shellQuote(path)} 2>/dev/null || echo -1`,
        { timeoutMs: 10_000 },
      );
      const totalLines = Math.max(0, Number.parseInt(totalR.stdout.trim(), 10) || 0);

      let cmd: string;
      let truncated = false;
      if (input.offset === undefined && input.limit === undefined) {
        cmd = `cat ${shellQuote(path)}`;
      } else {
        const startLine = (input.offset ?? 0) + 1;
        const limit = input.limit ?? Math.max(totalLines - startLine + 1, 0);
        const endLine = startLine + limit - 1;
        cmd = `sed -n '${String(startLine)},${String(endLine)}p' ${shellQuote(path)}`;
        if (endLine < totalLines) truncated = true;
      }
      const r = await dockerExec(rec.containerName, cmd, { timeoutMs: 15_000 });
      if (r.exitCode !== 0) return err(failed(`read ${input.path}: ${r.stderr || `exit ${String(r.exitCode)}`}`));
      return ok({ path: input.path, content: r.stdout, truncated, totalLines });
    },

    async writeFile(id: WorkingCopyId, input: WriteInput): Promise<Result<WriteOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const path = resolveInside(input.path);
      const dir = path.substring(0, path.lastIndexOf('/')) || '/';
      const r = await dockerExec(
        rec.containerName,
        `mkdir -p ${shellQuote(dir)} && cat > ${shellQuote(path)}`,
        { input: input.content, timeoutMs: 30_000 },
      );
      if (r.exitCode !== 0) return err(failed(`write ${input.path}: ${r.stderr}`));
      return ok({ path: input.path, bytesWritten: Buffer.byteLength(input.content, 'utf8') });
    },

    async editFile(id: WorkingCopyId, input: EditInput): Promise<Result<EditOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const path = resolveInside(input.path);
      const cur = await dockerExec(rec.containerName, `cat ${shellQuote(path)}`, { timeoutMs: 15_000 });
      if (cur.exitCode !== 0) return err(failed(`read ${input.path}: ${cur.stderr || `exit ${String(cur.exitCode)}`}`));

      const content = cur.stdout;
      const replaceAll = input.replaceAll === true;
      if (replaceAll) {
        const occurrences = content.split(input.oldString).length - 1;
        if (occurrences === 0) {
          return err(failed(`oldString not found in ${input.path}`));
        }
        const next = content.split(input.oldString).join(input.newString);
        const w = await dockerExec(rec.containerName, `cat > ${shellQuote(path)}`, {
          input: next,
          timeoutMs: 30_000,
        });
        if (w.exitCode !== 0) return err(failed(`write ${input.path}: ${w.stderr}`));
        return ok({ path: input.path, occurrencesReplaced: occurrences });
      }

      const idx = content.indexOf(input.oldString);
      if (idx === -1) return err(failed(`oldString not found in ${input.path}`));
      const nextIdx = content.indexOf(input.oldString, idx + 1);
      if (nextIdx !== -1) {
        return err(failed(`oldString appears multiple times in ${input.path}; use replaceAll`));
      }
      const next = content.slice(0, idx) + input.newString + content.slice(idx + input.oldString.length);
      const w = await dockerExec(rec.containerName, `cat > ${shellQuote(path)}`, {
        input: next,
        timeoutMs: 30_000,
      });
      if (w.exitCode !== 0) return err(failed(`write ${input.path}: ${w.stderr}`));
      return ok({ path: input.path, occurrencesReplaced: 1 });
    },

    async glob(id: WorkingCopyId, input: GlobInput): Promise<Result<GlobOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const cwd = input.cwd !== undefined && input.cwd.length > 0 ? resolveInside(input.cwd) : WORK_DIR;
      // Use shell glob via find + name. Glob pattern translation is intentionally
      // narrow for M1: support `*.ext` and `**/*.ext` style. Use find -path.
      const pattern = input.pattern;
      const cmd = pattern.includes('**')
        ? `cd ${shellQuote(cwd)} && find . -type f -path ${shellQuote('./' + pattern.replace(/\*\*\//, ''))} 2>/dev/null`
        : `cd ${shellQuote(cwd)} && find . -maxdepth 4 -type f -name ${shellQuote(pattern)} 2>/dev/null`;
      const r = await dockerExec(rec.containerName, cmd, { timeoutMs: 30_000 });
      if (r.exitCode !== 0 && r.stdout === '') {
        return err(failed(`glob failed: ${r.stderr}`));
      }
      const paths = r.stdout
        .split('\n')
        .map((s) => s.replace(/^\.\//, '').trim())
        .filter((s) => s.length > 0);
      return ok({ paths });
    },

    async exec(
      id: WorkingCopyId,
      input: ExecInput,
      signal: AbortSignal,
    ): Promise<Result<ExecOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      const start = Date.now();
      const timeoutMs = input.timeoutMs ?? defaultExecTimeoutMs;
      const r = await dockerExec(rec.containerName, `cd /workspace && ${input.command}`, {
        signal,
        timeoutMs,
        ...(input.env !== undefined ? { env: input.env } : {}),
      });
      const durationMs = Date.now() - start;
      if (r.timedOut) {
        return err({ kind: 'timeout', reason: `exec timed out after ${String(timeoutMs)}ms` });
      }
      if (r.killed && signal.aborted) {
        return err({ kind: 'timeout', reason: 'exec aborted by signal' });
      }
      const truncated = r.stdout.length + r.stderr.length >= 8 * 1024 * 1024 - 1024;
      return ok({
        stdout: r.stdout,
        stderr: r.stderr,
        exitCode: r.exitCode,
        durationMs,
        truncated,
      });
    },

    async fetchHttp(
      id: WorkingCopyId,
      input: FetchInput,
      signal: AbortSignal,
    ): Promise<Result<FetchOutput, SandboxError>> {
      const rec = containers.get(id);
      if (rec === undefined) return err(notProvisioned(`unknown working copy ${id}`));
      if (!isAllowed(config.fetchAllowlist, input.url)) {
        return err({ kind: 'permission_denied', reason: `URL not in allowlist: ${input.url}` });
      }
      // Run host-side fetch (M1). Container-level network isolation is M2.
      const controller = new AbortController();
      const onAbort = (): void => {
        controller.abort();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      try {
        const init: RequestInit = {
          method: input.method ?? 'GET',
          ...(input.headers !== undefined ? { headers: input.headers } : {}),
          ...(input.body !== undefined ? { body: input.body } : {}),
          signal: controller.signal,
        };
        const res = await fetch(input.url, init);
        const buffer = await res.arrayBuffer();
        const truncated = buffer.byteLength > MAX_FETCH_BODY_BYTES;
        const slice = truncated ? buffer.slice(0, MAX_FETCH_BODY_BYTES) : buffer;
        const body = new TextDecoder('utf-8').decode(slice);
        const headersOut: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          headersOut[k] = v;
        });
        return ok({ status: res.status, headers: headersOut, body, truncated });
      } catch (e) {
        if (signal.aborted) return err({ kind: 'timeout', reason: 'fetch aborted by signal' });
        return err(failed(`fetch ${input.url}: ${e instanceof Error ? e.message : String(e)}`));
      } finally {
        signal.removeEventListener('abort', onAbort);
      }
    },

    async health() {
      const info = await dockerInfo();
      if (info.ok) return ok({ ok: true } as const);
      return ok({ ok: false, reason: info.reason ?? 'docker daemon unreachable' } as const);
    },
  };
}

function resolveInside(p: string): string {
  if (p.startsWith('/')) {
    if (!p.startsWith(`${WORK_DIR}/`) && p !== WORK_DIR) {
      throw new Error(`path escapes /workspace: ${p}`);
    }
    return p;
  }
  return `${WORK_DIR}/${p}`;
}
