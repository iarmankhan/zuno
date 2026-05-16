// Lazy sandbox provisioning (#50). Lives in @zuno-ai/agent-loop because
// `dispatchTool` is the trigger — first sandbox-touching tool call on a
// session in `workspace_state='none'` spins up a working copy on
// demand. Pure-LLM turns never reach this path.
//
// The whole flow lived in `apps/api-gateway/src/routes.ts` until #50;
// it moved here so the harness owns the workspace lifecycle (state
// transitions, env merging, secret fetch) and the gateway just creates
// session rows.

import { err, ok, type Result } from 'neverthrow';
import type { OrgId, SessionId, WorkingCopyId } from '@zuno-ai/shared';
import { archiveRef as brandArchiveRef, type SandboxError, type WorkspaceController } from '@zuno-ai/sandbox/interface';
import type { Session, Storage } from '@zuno-ai/storage/interface';
import { timedLifecycle } from './lifecycle-telemetry.js';

export interface SandboxEnvPolicy {
  /** Strict allowlist of host env-var names that may pass through. */
  readonly passthroughNames: readonly string[];
}

export interface ProvisionDeps {
  readonly storage: Storage;
  readonly sandbox?: WorkspaceController;
  readonly workspaceController?: WorkspaceController;
  readonly sandboxKind?: string;
  readonly sandboxEnvPolicy?: SandboxEnvPolicy;
  /** Source of host env values eligible for passthrough. Defaults to process.env. */
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
}

export type ProvisionError =
  | { readonly kind: 'sandbox_failed'; readonly reason: string }
  | { readonly kind: 'storage_failed'; readonly reason: string };

export interface EnsuredWorkspace {
  readonly workingCopyId: WorkingCopyId;
}

/**
 * Bring the session's workspace into `active` state.
 *
 * State transitions handled here:
 *   none      → fresh provision (creates WC, flips state to 'active')
 *   active    → no-op (already running)
 *   idle      → flip to 'active' (still attached, just bump state)
 *   paused    → resumeWorkingCopy → 'active'
 *   archived  → restoreFromArchive → 'active' (or fresh if archive lost)
 *   destroyed → fresh provision (conversation context still in messages)
 */
export async function ensureWorkspaceReady(
  deps: ProvisionDeps,
  session: Session,
): Promise<Result<EnsuredWorkspace, ProvisionError>> {
  const controller = resolveProvisionController(deps);
  switch (session.workspaceState) {
    case 'active':
    case 'idle': {
      if (session.workingCopyId === null) {
        return err({
          kind: 'storage_failed',
          reason: `session.workspaceState=${session.workspaceState} but workingCopyId is null`,
        });
      }
      if (session.workspaceState === 'idle') {
        const flip = await deps.storage.setWorkspaceState(session.id, 'active');
        if (!flip.isOk()) return err({ kind: 'storage_failed', reason: JSON.stringify(flip.error) });
      }
      return ok({ workingCopyId: session.workingCopyId });
    }
    case 'paused': {
      if (session.workingCopyId === null) {
        return err({
          kind: 'storage_failed',
          reason: 'session.workspaceState=paused but workingCopyId is null',
        });
      }
      const wcId = session.workingCopyId;
      const resumed = await timedLifecycle(deps.storage, session.id, 'resumeWorkingCopy', () =>
        controller.resumeWorkingCopy(wcId),
      );
      if (!resumed.isOk()) {
        return err({
          kind: 'sandbox_failed',
          reason: sandboxReason('resumeWorkingCopy', resumed.error),
        });
      }
      const flip = await deps.storage.setWorkspaceState(session.id, 'active');
      if (!flip.isOk()) return err({ kind: 'storage_failed', reason: JSON.stringify(flip.error) });
      return ok({ workingCopyId: wcId });
    }
    case 'archived': {
      if (session.archiveRef === null) {
        // Inconsistent state (no ref to restore from): fall back to
        // fresh sandbox; conversation context still in messages table.
        return provisionFresh(deps, session);
      }
      const ref = brandArchiveRef(session.archiveRef);
      const restored = await timedLifecycle(
        deps.storage,
        session.id,
        'restoreFromArchive',
        () => controller.restoreFromArchive(ref),
      );
      if (!restored.isOk()) {
        // Archive corrupted or vendor lost it — fall back to fresh
        // provisioning. Conversation context still in messages so the
        // agent picks up cleanly with full history, just an empty
        // filesystem. This is the resilience guarantee #51 calls out.
        return provisionFresh(deps, session);
      }
      const flip = await deps.storage.setWorkspaceState(
        session.id,
        'active',
        null /* clear archive_ref */,
        restored.value,
      );
      if (!flip.isOk()) return err({ kind: 'storage_failed', reason: JSON.stringify(flip.error) });
      return ok({ workingCopyId: restored.value });
    }
    case 'none':
    case 'destroyed':
      return provisionFresh(deps, session);
  }
}

async function provisionFresh(
  deps: ProvisionDeps,
  session: Session,
): Promise<Result<EnsuredWorkspace, ProvisionError>> {
  const controller = resolveProvisionController(deps);
  const provisioned = await controller.provisionWorkspace({});
  if (!provisioned.isOk()) {
    return err({ kind: 'sandbox_failed', reason: sandboxReason('provisionWorkspace', provisioned.error) });
  }

  const upsert = await deps.storage.upsertWorkspace({
    orgId: session.orgId,
    sandboxKind: deps.sandboxKind ?? 'local-docker',
    sandboxRef: provisioned.value.sandboxRef,
    baseSnapshot: provisioned.value.baseSnapshot,
    status: 'ready',
  });
  if (!upsert.isOk()) {
    return err({ kind: 'storage_failed', reason: `upsertWorkspace: ${JSON.stringify(upsert.error)}` });
  }

  const env = await buildSandboxEnv(deps, session.orgId);
  if (!env.ok) return err({ kind: 'storage_failed', reason: env.detail });

  const wcSandbox = await timedLifecycle(deps.storage, session.id, 'createWorkingCopy', () =>
    controller.createWorkingCopy({
      workspaceId: upsert.value.id,
      sessionId: session.id,
      fromSnapshot: provisioned.value.baseSnapshot,
      branchName: deriveBranchName(session.id),
      env: env.env,
    }),
  );
  if (!wcSandbox.isOk()) {
    return err({ kind: 'sandbox_failed', reason: sandboxReason('createWorkingCopy', wcSandbox.error) });
  }

  const wcRow = await deps.storage.createWorkingCopy({
    id: wcSandbox.value.workingCopyId,
    workspaceId: upsert.value.id,
    sessionId: session.id,
    sandboxRef: wcSandbox.value.sandboxRef,
    branchName: deriveBranchName(session.id),
  });
  if (!wcRow.isOk()) {
    return err({
      kind: 'storage_failed',
      reason: `createWorkingCopy: ${JSON.stringify(wcRow.error)}`,
    });
  }

  // setSessionWorkspace links the workspace + working_copy on the session
  // row. setWorkspaceState then flips workspace_state to 'active' (and
  // could set archive_ref=null if there was an old one — restore flow
  // covers that).
  const linked = await deps.storage.setSessionWorkspace(
    session.id,
    upsert.value.id,
    wcSandbox.value.workingCopyId,
  );
  if (!linked.isOk()) {
    return err({
      kind: 'storage_failed',
      reason: `setSessionWorkspace: ${JSON.stringify(linked.error)}`,
    });
  }
  const flip = await deps.storage.setWorkspaceState(session.id, 'active', null);
  if (!flip.isOk()) {
    return err({ kind: 'storage_failed', reason: `setWorkspaceState: ${JSON.stringify(flip.error)}` });
  }

  return ok({ workingCopyId: wcSandbox.value.workingCopyId });
}

interface EnvBuildResult {
  readonly ok: boolean;
  readonly env: Readonly<Record<string, string>>;
  readonly detail: string;
}

async function buildSandboxEnv(deps: ProvisionDeps, orgIdValue: OrgId): Promise<EnvBuildResult> {
  const policy = deps.sandboxEnvPolicy ?? { passthroughNames: [] };
  const hostEnv = deps.hostEnv ?? process.env;
  const passthrough: Record<string, string> = {};
  for (const name of policy.passthroughNames) {
    const value = hostEnv[name];
    if (typeof value === 'string') passthrough[name] = value;
  }

  const secrets = await deps.storage.getOrgSecrets(orgIdValue);
  if (!secrets.isOk()) {
    if (secrets.error.kind === 'unavailable') {
      // ZUNO_SECRET_ENCRYPTION_KEY not configured — fail-open with
      // passthrough only.
      return { ok: true, env: passthrough, detail: '' };
    }
    return {
      ok: false,
      env: {},
      detail: `getOrgSecrets failed: ${JSON.stringify(secrets.error)}`,
    };
  }
  return { ok: true, env: { ...passthrough, ...secrets.value }, detail: '' };
}

function deriveBranchName(sid: SessionId): string {
  return `agent/zuno-${String(sid).slice(0, 8)}`;
}

function sandboxReason(method: string, e: SandboxError): string {
  return `sandbox.${method}: ${e.kind}${'reason' in e ? ': ' + e.reason : ''}`;
}

function resolveProvisionController(deps: ProvisionDeps): WorkspaceController {
  const controller = deps.workspaceController ?? deps.sandbox;
  if (controller === undefined) {
    throw new Error('ProvisionDeps is missing a workspace controller');
  }
  return controller;
}
