import { execa, type Options as ExecaOptions, type Result as ExecaResult } from 'execa';

export interface DockerExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly timedOut: boolean;
  readonly killed: boolean;
}

export interface DockerExecOpts {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly input?: string;
  readonly env?: Record<string, string>;
  readonly maxBufferBytes?: number;
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function asExecResult(out: ExecaResult): DockerExecResult {
  const exitCode = typeof out.exitCode === 'number' ? out.exitCode : -1;
  const stdout = typeof out.stdout === 'string' ? out.stdout : '';
  const stderr = typeof out.stderr === 'string' ? out.stderr : '';
  return {
    stdout,
    stderr,
    exitCode,
    timedOut: out.timedOut,
    killed: out.isCanceled || out.isTerminated,
  };
}

export async function runDocker(args: readonly string[], opts: DockerExecOpts = {}): Promise<DockerExecResult> {
  const execOpts: ExecaOptions = {
    encoding: 'utf8',
    reject: false,
    stripFinalNewline: false, // preserve byte-exact stdout for file ops
    maxBuffer: opts.maxBufferBytes ?? 8 * 1024 * 1024,
    ...(opts.signal !== undefined ? { cancelSignal: opts.signal } : {}),
    ...(opts.timeoutMs !== undefined ? { timeout: opts.timeoutMs } : {}),
    ...(opts.input !== undefined ? { input: opts.input } : {}),
    ...(opts.env !== undefined ? { env: opts.env } : {}),
  };
  const out = await execa('docker', [...args], execOpts);
  return asExecResult(out);
}

export async function dockerInfo(): Promise<{ ok: boolean; reason?: string }> {
  const r = await runDocker(['info'], { timeoutMs: 5_000 });
  if (r.exitCode === 0) return { ok: true };
  return { ok: false, reason: r.stderr.trim() || 'docker info failed' };
}

/**
 * Run a command inside a container via docker exec. Returns demuxed stdout/stderr.
 * Honors AbortSignal and timeoutMs. exit code captured via docker's exit semantics.
 */
export async function dockerExec(
  containerId: string,
  cmd: string,
  opts: DockerExecOpts = {},
): Promise<DockerExecResult> {
  const args = ['exec'];
  if (opts.input !== undefined) args.push('-i');
  if (opts.env !== undefined) {
    for (const [k, v] of Object.entries(opts.env)) {
      args.push('-e', `${k}=${v}`);
    }
  }
  args.push(containerId, 'sh', '-c', cmd);
  return runDocker(args, opts);
}
