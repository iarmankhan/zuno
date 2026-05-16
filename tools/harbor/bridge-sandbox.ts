import http from 'node:http';
import path from 'node:path';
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
  ExecutionSandbox,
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

interface BridgeExecResponse {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly durationMs: number;
}

export interface HarborBridgeSandboxConfig {
  readonly bridgeUrl: string;
  readonly defaultTimeoutMs?: number;
}

interface WorkingCopyRecord {
  readonly sandboxRef: string;
  readonly env: Readonly<Record<string, string>>;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_FETCH_BODY_BYTES = 4 * 1024 * 1024;

export function createHarborBridgeSandbox(config: HarborBridgeSandboxConfig): Sandbox {
  const workingCopies = new Map<WorkingCopyId, WorkingCopyRecord>();
  const defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async provisionWorkspace(_input: ProvisionWorkspaceInput): Promise<Result<ProvisionedWorkspace, SandboxError>> {
      const id = brandWorkspaceId(newId());
      return ok({
        workspaceId: id,
        sandboxRef: 'harbor-bridge',
        baseSnapshot: snapshotId('harbor-bridge'),
      });
    },

    async snapshot(_workspaceId: WorkspaceId): Promise<Result<SnapshotId, SandboxError>> {
      return err(unavailable('harbor bridge does not snapshot benchmark environments'));
    },

    async createWorkingCopy(_input: CreateWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      return err(unsupported('harbor bridge requires attachWorkingCopy for externally managed environments'));
    },

    async attachWorkingCopy(input: AttachWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>> {
      const wcId = brandWorkingCopyId(newId());
      workingCopies.set(wcId, {
        sandboxRef: input.sandboxRef,
        env: input.env ?? {},
      });
      return ok({ workingCopyId: wcId, sandboxRef: input.sandboxRef });
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>> {
      workingCopies.delete(id);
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
      return err(unsupported('harbor bridge cannot archive externally managed environments'));
    },

    async restoreFromArchive(_ref: ArchiveRef): Promise<Result<WorkingCopyId, SandboxError>> {
      return err(unsupported('harbor bridge cannot restore archived environments'));
    },

    async readFile(id: WorkingCopyId, input: ReadInput): Promise<Result<ReadOutput, SandboxError>> {
      const record = getRecord(workingCopies, id);
      if (record.isErr()) return err(record.error);
      const target = shellQuote(normalizePath(input.path));
      const total = await bridgeExec(config.bridgeUrl, {
        command: `wc -l < ${target} 2>/dev/null || echo 0`,
        cwd: record.value.sandboxRef,
        env: record.value.env,
        timeoutMs: 10_000,
      });
      if (total.isErr()) return err(total.error);
      const totalLines = Math.max(0, Number.parseInt(total.value.stdout.trim(), 10) || 0);

      let command = `cat ${target}`;
      let truncated = false;
      if (input.offset !== undefined || input.limit !== undefined) {
        const start = (input.offset ?? 0) + 1;
        const limit = input.limit ?? Math.max(totalLines - start + 1, 0);
        const end = start + limit - 1;
        command = `sed -n '${String(start)},${String(end)}p' ${target}`;
        truncated = end < totalLines;
      }
      const read = await bridgeExec(config.bridgeUrl, {
        command,
        cwd: record.value.sandboxRef,
        env: record.value.env,
        timeoutMs: 15_000,
      });
      if (read.isErr()) return err(read.error);
      return ok({
        path: input.path,
        content: read.value.stdout,
        truncated,
        totalLines,
      });
    },

    async writeFile(id: WorkingCopyId, input: WriteInput): Promise<Result<WriteOutput, SandboxError>> {
      const record = getRecord(workingCopies, id);
      if (record.isErr()) return err(record.error);
      const normalizedPath = normalizePath(input.path);
      const quotedPath = shellQuote(normalizedPath);
      const dir = shellQuote(path.posix.dirname(normalizedPath));
      const b64 = Buffer.from(input.content, 'utf8').toString('base64');
      const write = await bridgeExec(config.bridgeUrl, {
        command: `mkdir -p ${dir} && printf %s ${shellQuote(b64)} | base64 -d > ${quotedPath}`,
        cwd: record.value.sandboxRef,
        env: record.value.env,
        timeoutMs: 30_000,
      });
      if (write.isErr()) return err(write.error);
      return ok({
        path: input.path,
        bytesWritten: Buffer.byteLength(input.content, 'utf8'),
      });
    },

    async editFile(id: WorkingCopyId, input: EditInput): Promise<Result<EditOutput, SandboxError>> {
      const read = await this.readFile(id, { path: input.path });
      if (read.isErr()) return err(read.error);
      const content = read.value.content;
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
      const write = await this.writeFile(id, { path: input.path, content: updated });
      if (write.isErr()) return err(write.error);
      return ok({
        path: input.path,
        occurrencesReplaced: input.replaceAll === true ? occurrences : 1,
        startLine,
      });
    },

    async glob(id: WorkingCopyId, input: GlobInput): Promise<Result<GlobOutput, SandboxError>> {
      const record = getRecord(workingCopies, id);
      if (record.isErr()) return err(record.error);
      const searchCwd = input.cwd !== undefined ? normalizePath(input.cwd) : '.';
      const find = await bridgeExec(config.bridgeUrl, {
        command: `find ${shellQuote(searchCwd)} -type f -print`,
        cwd: record.value.sandboxRef,
        env: record.value.env,
        timeoutMs: 20_000,
      });
      if (find.isErr()) return err(find.error);
      const { matchesGlob } = await import('node:path');
      const pattern = normalizePath(input.pattern);
      const paths = find.value.stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => normalizeGlobResult(line))
        .filter((line) => matchesGlob(line, pattern));
      return ok({ paths });
    },

    async exec(id: WorkingCopyId, input: ExecInput): Promise<Result<ExecOutput, SandboxError>> {
      const record = getRecord(workingCopies, id);
      if (record.isErr()) return err(record.error);
      return bridgeExec(config.bridgeUrl, {
        command: input.command,
        cwd: record.value.sandboxRef,
        env: { ...record.value.env, ...(input.env ?? {}) },
        timeoutMs: input.timeoutMs ?? defaultTimeoutMs,
      });
    },

    async fetchHttp(id: WorkingCopyId, input: FetchInput): Promise<Result<FetchOutput, SandboxError>> {
      const record = getRecord(workingCopies, id);
      if (record.isErr()) return err(record.error);
      const method = shellQuote(input.method ?? 'GET');
      const headerArgs =
        input.headers === undefined
          ? ''
          : Object.entries(input.headers)
              .map(([key, value]) => ` -H ${shellQuote(`${key}: ${value}`)}`)
              .join('');
      const bodyArg = input.body !== undefined ? ` --data-binary ${shellQuote(input.body)}` : '';
      const response = await bridgeExec(config.bridgeUrl, {
        command:
          `curl -sS -i -X ${method}${headerArgs}${bodyArg} ${shellQuote(input.url)}`,
        cwd: record.value.sandboxRef,
        env: record.value.env,
        timeoutMs: 30_000,
      });
      if (response.isErr()) return err(response.error);
      const parsed = parseHttpResponse(response.value.stdout);
      if (parsed === null) return err(failed('could not parse curl response'));
      const bodyBytes = Buffer.from(parsed.body, 'utf8');
      return ok({
        status: parsed.status,
        headers: parsed.headers,
        body: bodyBytes.byteLength > MAX_FETCH_BODY_BYTES
          ? bodyBytes.subarray(0, MAX_FETCH_BODY_BYTES).toString('utf8')
          : parsed.body,
        truncated: bodyBytes.byteLength > MAX_FETCH_BODY_BYTES,
      });
    },

    async health() {
      const ping = await bridgeExec(config.bridgeUrl, {
        command: 'pwd',
        cwd: '.',
        env: {},
        timeoutMs: 5_000,
      });
      return ping.isOk() ? ok({ ok: true as const }) : ok({ ok: false as const, reason: ping.error.reason });
    },
  };
}

async function bridgeExec(
  bridgeUrl: string,
  input: {
    readonly command: string;
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
  },
): Promise<Result<ExecOutput, SandboxError>> {
  const started = Date.now();
  const payload = JSON.stringify(input);
  try {
    console.error(
      `[harbor-bridge-client] exec start cwd=${input.cwd} timeoutMs=${String(input.timeoutMs)} commandLen=${String(input.command.length)}`,
    );
    const response = await postJson(`${bridgeUrl}/exec`, payload, input.timeoutMs);
    console.error(`[harbor-bridge-client] exec response status=${String(response.status)} afterMs=${String(Date.now() - started)}`);
    if (response.status < 200 || response.status >= 300) {
      return err(unavailable(`bridge responded ${String(response.status)}: ${response.body}`));
    }
    let parsed: BridgeExecResponse;
    try {
      parsed = JSON.parse(response.body) as BridgeExecResponse;
      console.error(
        `[harbor-bridge-client] exec parsed exitCode=${String(parsed.exitCode)} durationMs=${String(parsed.durationMs)} totalMs=${String(Date.now() - started)}`,
      );
    } catch (e) {
      console.error(
        `[harbor-bridge-client] exec parse_error afterMs=${String(Date.now() - started)} error=${stringifyError(e)}`,
      );
      return err(failed(`bridge returned invalid JSON: ${stringifyError(e)}`));
    }
    return ok({
      stdout: parsed.stdout,
      stderr: parsed.stderr,
      exitCode: parsed.exitCode,
      durationMs: parsed.durationMs,
      truncated: false,
    });
  } catch (e) {
    console.error(
      `[harbor-bridge-client] exec fetch_error afterMs=${String(Date.now() - started)} error=${stringifyError(e)}`,
    );
    return err(unavailable(`bridge request failed: ${stringifyError(e)}`));
  }
}

async function postJson(
  target: string,
  body: string,
  timeoutMs: number,
): Promise<{ readonly status: number; readonly body: string }> {
  const url = new URL(target);
  return await new Promise((resolve, reject) => {
    const request = http.request(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port.length > 0 ? Number.parseInt(url.port, 10) : 80,
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    request.setTimeout(timeoutMs, () => {
      request.destroy(new Error(`bridge request timeout after ${String(timeoutMs)}ms`));
    });
    request.on('error', reject);
    request.write(body);
    request.end();
  });
}

function getRecord(
  workingCopies: Map<WorkingCopyId, WorkingCopyRecord>,
  id: WorkingCopyId,
): Result<WorkingCopyRecord, SandboxError> {
  const record = workingCopies.get(id);
  return record !== undefined ? ok(record) : err(notProvisioned(`unknown working copy ${id}`));
}

function parseHttpResponse(raw: string): { status: number; headers: Record<string, string>; body: string } | null {
  const sep = raw.includes('\r\n\r\n') ? '\r\n\r\n' : '\n\n';
  const idx = raw.indexOf(sep);
  if (idx === -1) return null;
  const headerBlock = raw.slice(0, idx);
  const body = raw.slice(idx + sep.length);
  const lines = headerBlock.split(/\r?\n/);
  const statusMatch = /^HTTP\/[\d.]+\s+(\d+)/.exec(lines[0] ?? '');
  if (statusMatch === null) return null;
  const headers: Record<string, string> = {};
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return { status: Number.parseInt(statusMatch[1] ?? '0', 10), headers, body };
}

function normalizePath(input: string): string {
  const normalized = input.startsWith('/workspace/') ? input.slice('/workspace/'.length) : input;
  return path.posix.normalize(normalized);
}

function normalizeGlobResult(input: string): string {
  if (input === '.') return input;
  return input.startsWith('./') ? input.slice(2) : input;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function failed(reason: string): SandboxError {
  return { kind: 'execution_failed', reason };
}

function unavailable(reason: string): SandboxError {
  return { kind: 'unavailable', reason };
}

function unsupported(reason: string): SandboxError {
  return { kind: 'unsupported_operation', reason };
}

function notProvisioned(reason: string): SandboxError {
  return { kind: 'not_provisioned', reason };
}

function stringifyError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
