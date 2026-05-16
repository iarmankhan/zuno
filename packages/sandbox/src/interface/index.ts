import type { Result } from 'neverthrow';
import { z } from 'zod';
import type { SessionId, SnapshotId, WorkingCopyId, WorkspaceId } from '@zuno-ai/shared';

export type { SnapshotId } from '@zuno-ai/shared';

/**
 * Vendor-side handle to an archived working copy. Opaque to the harness:
 * Daytona sees an archive id, E2B sees an object-store key, Docker sees
 * an image tag. The sandbox impl that wrote the value is the only one
 * that knows how to use it. The harness round-trips it through storage
 * (`Session.archiveRef`) and hands it back to `restoreFromArchive`.
 */
export type ArchiveRef = string & { readonly __brand: 'ArchiveRef' };
export const archiveRef = (s: string): ArchiveRef => s as ArchiveRef;

export type SandboxError =
  | { readonly kind: 'not_provisioned'; readonly reason: string }
  | { readonly kind: 'unhealthy'; readonly reason: string }
  | { readonly kind: 'timeout'; readonly reason: string }
  | { readonly kind: 'permission_denied'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string }
  | { readonly kind: 'execution_failed'; readonly reason: string }
  /**
   * Returned by impls that don't support a particular lifecycle op —
   * notably local-docker has no archive primitive. The lifecycle
   * janitor handles this by skipping the affected transition (e.g.
   * paused → archived → destroyed collapses to paused → destroyed).
   */
  | { readonly kind: 'unsupported_operation'; readonly reason: string };

export interface ProvisionWorkspaceInput {
  /**
   * Optional override for the base image. When unset, the driver uses its
   * configured default. The base snapshot is the image with tooling
   * preinstalled (git, curl, jq, ripgrep) — the harness does NOT clone or
   * seed any repo. Cloning is the agent's job via `bash`, with credentials
   * supplied through `CreateWorkingCopyInput.env`.
   */
  readonly baseImage?: string;
}

export interface CreateWorkingCopyInput {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  readonly fromSnapshot?: SnapshotId;
  readonly branchName: string;
  /**
   * Opaque env vars injected into the container at start time. The harness
   * does not inspect what these are for — they are sourced from the per-org
   * secrets table (#47) plus the gateway's `SANDBOX_ENV_PASSTHROUGH`
   * allowlist. Typical contents: `GH_TOKEN`, `GIT_AUTHOR_NAME`,
   * `GIT_AUTHOR_EMAIL`, internal-API keys, npm registry tokens.
   */
  readonly env?: Record<string, string>;
}

export interface AttachWorkingCopyInput {
  readonly workspaceId: WorkspaceId;
  readonly sessionId: SessionId;
  /**
   * Provider-specific reference to the already-existing execution target.
   * For direct-system this is a host path under the configured root.
   */
  readonly sandboxRef: string;
  readonly branchName: string;
  readonly env?: Record<string, string>;
}

export interface ProvisionedWorkspace {
  readonly workspaceId: WorkspaceId;
  readonly sandboxRef: string;
  readonly baseSnapshot: SnapshotId;
}

export interface ProvisionedWorkingCopy {
  readonly workingCopyId: WorkingCopyId;
  readonly sandboxRef: string;
}

export const ReadInput = z.object({
  path: z.string().min(1),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(2000).optional(),
});
export type ReadInput = z.infer<typeof ReadInput>;

export const ReadOutput = z.object({
  path: z.string(),
  content: z.string(),
  truncated: z.boolean(),
  totalLines: z.number().int().nonnegative(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().nonnegative().optional(),
});
export type ReadOutput = z.infer<typeof ReadOutput>;

export const WriteInput = z.object({
  path: z.string().min(1),
  content: z.string(),
});
export type WriteInput = z.infer<typeof WriteInput>;

export const WriteOutput = z.object({ path: z.string(), bytesWritten: z.number().int().nonnegative() });
export type WriteOutput = z.infer<typeof WriteOutput>;

export const EditInput = z.object({
  path: z.string().min(1),
  oldString: z.string(),
  newString: z.string(),
  replaceAll: z.boolean().optional(),
  startLine: z.number().int().positive().optional(),
});
export type EditInput = z.infer<typeof EditInput>;

export const EditOutput = z.object({
  path: z.string(),
  occurrencesReplaced: z.number().int().nonnegative(),
  startLine: z.number().int().positive().optional(),
});
export type EditOutput = z.infer<typeof EditOutput>;

export const GlobInput = z.object({ pattern: z.string().min(1), cwd: z.string().optional() });
export type GlobInput = z.infer<typeof GlobInput>;

export const GlobOutput = z.object({ paths: z.array(z.string()) });
export type GlobOutput = z.infer<typeof GlobOutput>;

export const ExecInput = z.object({
  command: z.string().min(1),
  timeoutMs: z.number().int().positive().optional(),
  env: z.record(z.string(), z.string()).optional(),
});
export type ExecInput = z.infer<typeof ExecInput>;

export const ExecOutput = z.object({
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int(),
  durationMs: z.number().int().nonnegative(),
  truncated: z.boolean(),
});
export type ExecOutput = z.infer<typeof ExecOutput>;

export const FetchInput = z.object({
  url: z.string().url(),
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
});
export type FetchInput = z.infer<typeof FetchInput>;

export const FetchOutput = z.object({
  status: z.number().int(),
  headers: z.record(z.string(), z.string()),
  body: z.string(),
  truncated: z.boolean(),
});
export type FetchOutput = z.infer<typeof FetchOutput>;

export interface ExecutionSurface {
  readonly kind: string;
  readonly targetRef: string;
  readonly workingDirectory: string;
  readonly environmentDetails?: string;

  readFile(input: ReadInput): Promise<Result<ReadOutput, SandboxError>>;
  writeFile(input: WriteInput): Promise<Result<WriteOutput, SandboxError>>;
  editFile(input: EditInput): Promise<Result<EditOutput, SandboxError>>;
  glob(input: GlobInput): Promise<Result<GlobOutput, SandboxError>>;
  exec(input: ExecInput): Promise<Result<ExecOutput, SandboxError>>;
  fetchHttp(input: FetchInput): Promise<Result<FetchOutput, SandboxError>>;
  health(): Promise<Result<{ readonly ok: true } | { readonly ok: false; readonly reason: string }, SandboxError>>;
}

export interface ExecutionSandbox {
  readFile(id: WorkingCopyId, input: ReadInput): Promise<Result<ReadOutput, SandboxError>>;
  writeFile(id: WorkingCopyId, input: WriteInput): Promise<Result<WriteOutput, SandboxError>>;
  editFile(id: WorkingCopyId, input: EditInput): Promise<Result<EditOutput, SandboxError>>;
  glob(id: WorkingCopyId, input: GlobInput): Promise<Result<GlobOutput, SandboxError>>;
  exec(id: WorkingCopyId, input: ExecInput, signal: AbortSignal): Promise<Result<ExecOutput, SandboxError>>;
  fetchHttp(
    id: WorkingCopyId,
    input: FetchInput,
    signal: AbortSignal,
  ): Promise<Result<FetchOutput, SandboxError>>;
  health(): Promise<Result<{ readonly ok: true } | { readonly ok: false; readonly reason: string }, SandboxError>>;
}

export interface WorkspaceController {
  provisionWorkspace(input: ProvisionWorkspaceInput): Promise<Result<ProvisionedWorkspace, SandboxError>>;
  snapshot(workspaceId: WorkspaceId): Promise<Result<SnapshotId, SandboxError>>;
  createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>>;
  attachWorkingCopy(input: AttachWorkingCopyInput): Promise<Result<ProvisionedWorkingCopy, SandboxError>>;
  destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;
  pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;
  resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;

  /**
   * Archive the working copy's filesystem state and tear down the
   * running sandbox. Cheaper than keeping the WC paused for hours-to-
   * days idle. Returns a vendor-opaque `ArchiveRef` the harness will
   * persist on `Session.archiveRef` and hand back to
   * `restoreFromArchive` when a follow-up message arrives.
   *
   * Impls that have no archive primitive (e.g. local-docker dev
   * driver) MUST return `Result.err({ kind: 'unsupported_operation' })`
   * — the lifecycle janitor (#51) handles that by collapsing the
   * paused → archived → destroyed chain into paused → destroyed.
   */
  archiveWorkingCopy(id: WorkingCopyId): Promise<Result<ArchiveRef, SandboxError>>;

  /**
   * Restore a working copy from a previously-archived ref. Returns the
   * NEW working-copy id the harness should use going forward; the old
   * id from before the archive is dead.
   *
   * Impls without archive support MUST return `unsupported_operation`.
   * The lifecycle resume flow handles a corrupted/lost archive (any
   * other error) by falling back to a fresh provision — conversation
   * context is in the messages table, so the agent picks up cleanly
   * even when the filesystem state is gone.
   */
  restoreFromArchive(ref: ArchiveRef): Promise<Result<WorkingCopyId, SandboxError>>;
}

export interface Sandbox extends WorkspaceController, ExecutionSandbox {}

export function bindExecutionSurface(
  sandbox: ExecutionSandbox,
  id: WorkingCopyId,
  signal: AbortSignal,
  meta: {
    readonly kind?: string;
    readonly targetRef?: string;
    readonly workingDirectory?: string;
    readonly environmentDetails?: string;
  } = {},
): ExecutionSurface {
  return {
    kind: meta.kind ?? 'working_copy',
    targetRef: meta.targetRef ?? String(id),
    workingDirectory: meta.workingDirectory ?? '/workspace',
    ...(meta.environmentDetails !== undefined ? { environmentDetails: meta.environmentDetails } : {}),
    readFile: (input) => sandbox.readFile(id, input),
    writeFile: (input) => sandbox.writeFile(id, input),
    editFile: (input) => sandbox.editFile(id, input),
    glob: (input) => sandbox.glob(id, input),
    exec: (input) => sandbox.exec(id, input, signal),
    fetchHttp: (input) => sandbox.fetchHttp(id, input, signal),
    health: () => sandbox.health(),
  };
}
