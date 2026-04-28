import { Daytona, type Sandbox as DaytonaSandbox } from '@daytonaio/sdk';
import { err, ok, type Result } from 'neverthrow';
import {
  newId,
  snapshotId,
  workingCopyId as brandWorkingCopyId,
  workspaceId as brandWorkspaceId,
  type WorkingCopyId,
} from '@zuno/shared';
import {
  archiveRef as brandArchiveRef,
  type ArchiveRef,
  type CreateWorkingCopyInput,
  type EditInput,
  type EditOutput,
  type ExecInput,
  type ExecOutput,
  type FetchInput,
  type FetchOutput,
  type GlobInput,
  type GlobOutput,
  type ProvisionedWorkingCopy,
  type ProvisionedWorkspace,
  type ProvisionWorkspaceInput,
  type ReadInput,
  type ReadOutput,
  type Sandbox,
  type SandboxError,
  type WriteInput,
  type WriteOutput,
} from '@zuno/sandbox/interface';

export interface DaytonaSandboxConfig {
  readonly apiKey: string;
  readonly apiUrl?: string;
  /** Image used as the base when `provisionWorkspace` is called without an override. */
  readonly defaultImage?: string;
  /** Resource caps applied to each working-copy sandbox. */
  readonly resources?: { readonly cpu?: number; readonly memory?: number; readonly disk?: number };
  /**
   * Comma-separated CIDR allowlist applied to every working copy, in
   * addition to whatever per-call enforcement the harness adds. When set,
   * `networkBlockAll: true` is implied at the API. Empty / absent = full
   * outbound network (matches local-docker's M1 default).
   */
  readonly networkAllowList?: string;
  /** Default exec timeout when the caller does not supply one. */
  readonly defaultExecTimeoutMs?: number;
  /**
   * Daytona-side auto-delete delay, in minutes, applied after a sandbox
   * has been stopped. Production MUST leave this at the default `-1`
   * (never auto-delete) so the lifecycle janitor (#51) owns destroy
   * timing. Conformance / vendor-regression tests should set a small
   * positive value (e.g. 5) so a crashed test run doesn't leak sandboxes
   * against the account's concurrent-sandbox quota; pause/resume still
   * works because the cycle completes well before the timer fires.
   * `0` would auto-delete on stop, which breaks pause/resume — don't.
   */
  readonly autoDeleteIntervalMinutes?: number;
}

const DEFAULT_IMAGE = 'node:22-bookworm';
const DEFAULT_EXEC_TIMEOUT_MS = 10 * 60 * 1000;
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

function timeout(reason: string): SandboxError {
  return { kind: 'timeout', reason };
}

function isAbortLike(message: string): boolean {
  const m = message.toLowerCase();
  return m.includes('abort') || m.includes('cancel') || m.includes('timeout');
}

interface WorkingCopyRecord {
  readonly sandbox: DaytonaSandbox;
  readonly branchName: string;
  readonly snapshotRef: string;
}

export function createDaytonaSandbox(config: DaytonaSandboxConfig): Sandbox {
  const daytona = new Daytona({
    apiKey: config.apiKey,
    ...(config.apiUrl !== undefined ? { apiUrl: config.apiUrl } : {}),
  });
  const defaultImage = config.defaultImage ?? DEFAULT_IMAGE;
  const defaultExecTimeoutMs = config.defaultExecTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
  const autoDeleteInterval = config.autoDeleteIntervalMinutes ?? -1;
  const copies = new Map<WorkingCopyId, WorkingCopyRecord>();

  function getRecord(id: WorkingCopyId): Result<WorkingCopyRecord, SandboxError> {
    const r = copies.get(id);
    if (r === undefined) return err(notProvisioned(`unknown working copy ${id}`));
    return ok(r);
  }

  async function ensureWorkdir(sandbox: DaytonaSandbox): Promise<Result<void, SandboxError>> {
    try {
      // Daytona sandboxes ship with /home/<user> as cwd; we want /workspace
      // to match the local-docker driver and the conformance suite. mkdir -p
      // is idempotent so this is safe to call on every working copy. We
      // omit the cwd arg — Daytona's SDK example uses relative paths there,
      // and passing '/' has caused intermittent AggregateError failures.
      await sandbox.process.executeCommand(`mkdir -p ${WORK_DIR}`);
      return ok(undefined);
    } catch (e) {
      return err(failed(`mkdir /workspace failed: ${stringifyError(e)}`));
    }
  }

  async function execInside(
    record: WorkingCopyRecord,
    input: ExecInput,
    signal: AbortSignal,
  ): Promise<Result<ExecOutput, SandboxError>> {
    if (signal.aborted) return err(timeout('aborted before exec'));
    const start = Date.now();
    const timeoutSec = Math.ceil((input.timeoutMs ?? defaultExecTimeoutMs) / 1000);
    // Daytona's executeCommand returns combined output as `result` and
    // appears to truncate it when the wrapped command exits non-zero. Two
    // workarounds in one wrapper:
    //   1. Capture stdout + stderr to separate files so we can return them
    //      split (the Sandbox interface contract has stdout / stderr fields).
    //   2. Always exit 0 from the wrapper; embed the real exit code in the
    //      output via the EC sentinel so the caller can recover it.
    const SEP = '__ZUNO_SEP_3f4a8c__';
    const EC = '__ZUNO_EC_3f4a8c__';
    // The user's command runs in a subshell `( ... )` so an `exit N` from
    // inside terminates only the subshell — not the wrapper. (A brace group
    // `{ ...; }` shares the parent shell, so `exit 7` from the user's
    // command would skip the cat/printf calls below.)
    const wrapped =
      `bash -c ${shellQuote(
        `( ${input.command} ) 1>/tmp/zuno.out.$$ 2>/tmp/zuno.err.$$; ec=$?; ` +
          `cat /tmp/zuno.out.$$; printf '${SEP}'; cat /tmp/zuno.err.$$; ` +
          `printf '${EC}%d' "$ec"; rm -f /tmp/zuno.out.$$ /tmp/zuno.err.$$`,
      )}`;

    // Race the SDK call against the AbortSignal so caller-driven cancellation
    // produces a `timeout`-shaped error promptly. The remote process is left
    // running until Daytona's per-call timeout reaps it — acceptable for the
    // tests (which assert error kind, not server-side cleanup).
    const execPromise = record.sandbox.process.executeCommand(
      wrapped,
      WORK_DIR,
      input.env,
      timeoutSec,
    );
    const abortPromise = new Promise<never>((_, reject) => {
      const onAbort = (): void => {
        reject(new Error('aborted via AbortSignal'));
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });

    try {
      const result = await Promise.race([execPromise, abortPromise]);
      const combined = typeof result.result === 'string' ? result.result : '';
      // Recover real exit code from the EC sentinel; wrapper itself always
      // exits 0 so the SDK doesn't truncate `result`.
      const ecIdx = combined.indexOf(EC);
      const fallbackEc = typeof result.exitCode === 'number' ? result.exitCode : 1;
      const exitCode =
        ecIdx === -1 ? fallbackEc : Number.parseInt(combined.slice(ecIdx + EC.length), 10);
      const beforeEc = ecIdx === -1 ? combined : combined.slice(0, ecIdx);
      const sepIdx = beforeEc.indexOf(SEP);
      const stdout = sepIdx === -1 ? beforeEc : beforeEc.slice(0, sepIdx);
      const stderr = sepIdx === -1 ? '' : beforeEc.slice(sepIdx + SEP.length);
      return ok({
        stdout,
        stderr,
        exitCode: Number.isFinite(exitCode) ? exitCode : fallbackEc,
        durationMs: Date.now() - start,
        truncated: false,
      });
    } catch (e) {
      const msg = stringifyError(e);
      if (isAbortLike(msg)) {
        return err(timeout(msg));
      }
      return err(failed(`executeCommand failed: ${msg}`));
    }
  }

  return {
    async provisionWorkspace(
      input: ProvisionWorkspaceInput,
    ): Promise<Result<ProvisionedWorkspace, SandboxError>> {
      // Daytona has no concept of pre-provisioning a per-org "warm base"
      // distinct from a sandbox. We treat the image name itself as the
      // baseSnapshot ref — every createWorkingCopy spins a fresh sandbox
      // from this image. A future optimization can replace this with a real
      // Daytona snapshot per (orgId) for sub-second working-copy creation.
      const image = input.baseImage ?? defaultImage;
      const workspaceIdValue = brandWorkspaceId(newId());
      return ok({
        workspaceId: workspaceIdValue,
        sandboxRef: image,
        baseSnapshot: snapshotId(image),
      });
    },

    async snapshot(): Promise<Result<ReturnType<typeof snapshotId>, SandboxError>> {
      // Per-session snapshot is a future optimization; for now snapshots are
      // image-keyed only (see provisionWorkspace).
      return err(unavailable('per-session snapshots not implemented for Daytona adapter'));
    },

    async createWorkingCopy(
      input: CreateWorkingCopyInput,
    ): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      const image: string = input.fromSnapshot ?? defaultImage;
      try {
        const sandbox = await daytona.create(
          {
            image,
            ...(input.env !== undefined ? { envVars: input.env } : {}),
            ...(config.resources !== undefined ? { resources: config.resources } : {}),
            ...(config.networkAllowList !== undefined
              ? { networkAllowList: config.networkAllowList, networkBlockAll: true }
              : {}),
            // Non-ephemeral so pause/resume actually preserves filesystem
            // state — ephemeral sandboxes get deleted on stop, which would
            // break our pause primitive. autoDeleteInterval (in minutes)
            // is a Daytona-side safety net: in prod we disable it (-1)
            // and let the lifecycle janitor (#51) own destroy; in
            // conformance tests we set a small positive value so leaked
            // test sandboxes can't pile up against the account quota.
            ephemeral: false,
            autoDeleteInterval,
            labels: { 'zuno.session-id': input.sessionId, 'zuno.branch': input.branchName },
          },
          { timeout: 120 },
        );
        // Critical: daytona.create returns once the API row is created, but
        // the underlying sandbox VM may still be booting. Calling
        // executeCommand against a not-yet-started sandbox fails with an
        // axios AggregateError ("Can't assign requested address" / similar).
        // Block until the sandbox is actually ready to accept commands.
        try {
          await sandbox.waitUntilStarted(60);
        } catch (waitErr) {
          await daytona.delete(sandbox).catch(() => undefined);
          return err(unavailable(`sandbox failed to reach started state: ${stringifyError(waitErr)}`));
        }
        const idValue = brandWorkingCopyId(newId());
        copies.set(idValue, {
          sandbox,
          branchName: input.branchName,
          snapshotRef: image,
        });
        const ensured = await ensureWorkdir(sandbox);
        if (ensured.isErr()) {
          await daytona.delete(sandbox).catch(() => undefined);
          copies.delete(idValue);
          return err(ensured.error);
        }
        return ok({ workingCopyId: idValue, sandboxRef: sandbox.id });
      } catch (e) {
        return err(unavailable(`daytona.create failed: ${stringifyError(e)}`));
      }
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const r = copies.get(id);
      if (r === undefined) return ok(undefined);
      copies.delete(id);
      try {
        await daytona.delete(r.sandbox);
        return ok(undefined);
      } catch (e) {
        return err(failed(`daytona.delete failed: ${stringifyError(e)}`));
      }
    },

    async pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      try {
        await daytona.stop(r.value.sandbox);
        return ok(undefined);
      } catch (e) {
        return err(failed(`daytona.stop failed: ${stringifyError(e)}`));
      }
    },

    async resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      try {
        await daytona.start(r.value.sandbox);
        // After restart the sandbox VM is booting again — wait until
        // it accepts commands before returning, mirroring
        // createWorkingCopy's waitUntilStarted call.
        await r.value.sandbox.waitUntilStarted(60);
        return ok(undefined);
      } catch (e) {
        return err(failed(`daytona.start failed: ${stringifyError(e)}`));
      }
    },

    async archiveWorkingCopy(
      id: WorkingCopyId,
    ): Promise<Result<ArchiveRef, SandboxError>> {
      // Daytona requires a stopped sandbox before .archive(). The
      // sandbox.id is durable across archive — the harness stores it as
      // the ArchiveRef and feeds it back to restoreFromArchive.
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      try {
        await daytona.stop(r.value.sandbox);
        await r.value.sandbox.archive();
        const ref = brandArchiveRef(r.value.sandbox.id);
        copies.delete(id); // local WC id is dead; restore allocates a fresh one.
        return ok(ref);
      } catch (e) {
        return err(failed(`archiveWorkingCopy failed: ${stringifyError(e)}`));
      }
    },

    async restoreFromArchive(
      ref: ArchiveRef,
    ): Promise<Result<WorkingCopyId, SandboxError>> {
      try {
        // ArchiveRef IS the Daytona sandbox id (see archiveWorkingCopy).
        const sandbox = await daytona.get(String(ref));
        await daytona.start(sandbox);
        await sandbox.waitUntilStarted(60);
        const idValue = brandWorkingCopyId(newId());
        copies.set(idValue, {
          sandbox,
          // Restored WCs lose the original branch label; the harness's
          // session row carries it independently.
          branchName: 'restored',
          snapshotRef: sandbox.snapshot ?? defaultImage,
        });
        return ok(idValue);
      } catch (e) {
        return err(failed(`restoreFromArchive failed: ${stringifyError(e)}`));
      }
    },

    async readFile(
      id: WorkingCopyId,
      input: ReadInput,
    ): Promise<Result<ReadOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      const abs = resolveInside(input.path);
      try {
        const buffer = await r.value.sandbox.fs.downloadFile(abs);
        const full = buffer.toString('utf8');
        const lines = full.split('\n');
        const start = input.offset ?? 0;
        const end = input.limit !== undefined ? start + input.limit : lines.length;
        const slice = lines.slice(start, end).join('\n');
        return ok({
          path: input.path,
          content: slice,
          truncated: end < lines.length,
          totalLines: lines.length,
        });
      } catch (e) {
        return err(failed(`downloadFile failed: ${stringifyError(e)}`));
      }
    },

    async writeFile(
      id: WorkingCopyId,
      input: WriteInput,
    ): Promise<Result<WriteOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      const abs = resolveInside(input.path);
      const dir = abs.slice(0, abs.lastIndexOf('/'));
      try {
        if (dir.length > 0 && dir !== WORK_DIR) {
          await r.value.sandbox.fs.createFolder(dir, '755').catch(() => undefined);
        }
        const buf = Buffer.from(input.content, 'utf8');
        await r.value.sandbox.fs.uploadFile(buf, abs);
        return ok({ path: input.path, bytesWritten: buf.byteLength });
      } catch (e) {
        return err(failed(`uploadFile failed: ${stringifyError(e)}`));
      }
    },

    async editFile(
      id: WorkingCopyId,
      input: EditInput,
    ): Promise<Result<EditOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      const abs = resolveInside(input.path);
      try {
        const buffer = await r.value.sandbox.fs.downloadFile(abs);
        const before = buffer.toString('utf8');
        if (!before.includes(input.oldString)) {
          return err(failed('no match for oldString'));
        }
        const occurrences = before.split(input.oldString).length - 1;
        if (occurrences > 1 && input.replaceAll !== true) {
          return err(failed('multiple matches; pass replaceAll'));
        }
        const after =
          input.replaceAll === true
            ? before.split(input.oldString).join(input.newString)
            : before.replace(input.oldString, input.newString);
        await r.value.sandbox.fs.uploadFile(Buffer.from(after, 'utf8'), abs);
        return ok({ path: input.path, occurrencesReplaced: occurrences });
      } catch (e) {
        return err(failed(`editFile failed: ${stringifyError(e)}`));
      }
    },

    async glob(
      id: WorkingCopyId,
      input: GlobInput,
    ): Promise<Result<GlobOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      const cwd =
        input.cwd !== undefined && input.cwd.length > 0 ? `${WORK_DIR}/${input.cwd}` : WORK_DIR;
      // `find -name <pattern>` understands shell glob metachars (*, ?, [..]).
      const escaped = shellQuote(input.pattern);
      try {
        const out = await r.value.sandbox.process.executeCommand(
          `find . -type f -name ${escaped}`,
          cwd,
        );
        const stdout = typeof out.result === 'string' ? out.result : '';
        const paths = stdout
          .split('\n')
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
          .map((p) => (p.startsWith('./') ? p.slice(2) : p));
        return ok({ paths });
      } catch (e) {
        return err(failed(`glob failed: ${stringifyError(e)}`));
      }
    },

    async exec(
      id: WorkingCopyId,
      input: ExecInput,
      signal: AbortSignal,
    ): Promise<Result<ExecOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      return execInside(r.value, input, signal);
    },

    async fetchHttp(
      id: WorkingCopyId,
      input: FetchInput,
      signal: AbortSignal,
    ): Promise<Result<FetchOutput, SandboxError>> {
      const r = getRecord(id);
      if (r.isErr()) return err(r.error);
      const method = input.method ?? 'GET';
      const headerArgs = Object.entries(input.headers ?? {})
        .map(([k, v]) => `-H ${shellQuote(`${k}: ${v}`)}`)
        .join(' ');
      const bodyArg = input.body !== undefined ? `--data ${shellQuote(input.body)}` : '';
      // -s silent, -i include headers in body output, -X method, --max-time
      // for hard timeout, -L follow redirects.
      const cmd = `curl -s -i -L -X ${method} --max-time 30 ${headerArgs} ${bodyArg} ${shellQuote(input.url)}`;
      const exec = await execInside(r.value, { command: cmd }, signal);
      if (exec.isErr()) return err(exec.error);
      // curl exits non-zero on transport errors / missing tool; surface that
      // instead of returning a fake `status: 0` that violates the contract.
      if (exec.value.exitCode !== 0) {
        return err(
          failed(
            `curl exited ${String(exec.value.exitCode)}: ${(exec.value.stderr || exec.value.stdout).slice(0, 200)}`,
          ),
        );
      }
      const parsed = parseCurlResponse(exec.value.stdout);
      if (parsed.status === 0) {
        return err(failed('curl produced no parseable HTTP response'));
      }
      return ok({
        status: parsed.status,
        headers: parsed.headers,
        body: parsed.body,
        truncated: false,
      });
    },

    async health(): Promise<
      Result<{ readonly ok: true } | { readonly ok: false; readonly reason: string }, SandboxError>
    > {
      try {
        await daytona.list({}, 1, 1);
        return ok({ ok: true });
      } catch (e) {
        return ok({ ok: false, reason: stringifyError(e) });
      }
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

function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

function stringifyError(e: unknown): string {
  if (e instanceof AggregateError) {
    const inner = e.errors.map((x) => stringifyError(x)).join(' | ');
    return `${e.message}: [${inner}]`;
  }
  if (e instanceof Error) {
    const cause: unknown = 'cause' in e ? e.cause : undefined;
    const causeStr = cause !== undefined ? ` (cause: ${stringifyError(cause)})` : '';
    return `${e.message}${causeStr}`;
  }
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function parseCurlResponse(raw: string): {
  status: number;
  headers: Record<string, string>;
  body: string;
} {
  // curl -i emits one or more HTTP header blocks; with -L we want the final
  // block before the body. Some transports normalize \r\n → \n, so accept
  // both — strip CR everywhere and split on blank lines.
  const normalized = raw.replaceAll('\r\n', '\n');
  const blocks: string[] = [];
  let rest = normalized;
  for (;;) {
    const sep = rest.indexOf('\n\n');
    if (sep === -1) break;
    blocks.push(rest.slice(0, sep));
    rest = rest.slice(sep + 2);
    if (!rest.startsWith('HTTP/')) break;
  }
  const lastHeaderBlock = blocks[blocks.length - 1] ?? '';
  const lines = lastHeaderBlock.split('\n');
  const statusLine = lines[0] ?? '';
  const statusMatch = /^HTTP\/[\d.]+\s+(\d+)/.exec(statusLine);
  const status = statusMatch !== null ? Number.parseInt(statusMatch[1] ?? '0', 10) : 0;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    headers[k] = v;
  }
  return { status, headers, body: rest };
}
