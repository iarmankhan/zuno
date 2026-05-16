import type { AgentLoop } from '@zuno-ai/agent-loop';
import type { Sandbox, SandboxError } from '@zuno-ai/sandbox/interface';
import type { Session, Storage } from '@zuno-ai/storage/interface';

export interface WorkerConfig {
  readonly pollIntervalMs?: number;
  readonly heartbeatStaleMs?: number;
  readonly reaperIntervalMs?: number;
  /** Lifecycle-janitor tick (default 30s). */
  readonly lifecycleIntervalMs?: number;
  /** Idle → paused threshold (default 5 min). */
  readonly workspaceIdleTimeoutMs?: number;
  /** Paused → archived threshold (default 24h). */
  readonly workspaceArchiveTimeoutMs?: number;
  /** Archived → destroyed threshold (default 7 days). */
  readonly workspaceDestroyTimeoutMs?: number;
}

export interface JanitorDeps {
  readonly storage: Storage;
  readonly sandbox: Sandbox;
}

export interface LifecycleJanitorConfig {
  readonly idleTimeoutMs: number;
  readonly archiveTimeoutMs: number;
  readonly destroyTimeoutMs: number;
}

export interface RunningWorker {
  stop(): Promise<void>;
}

/**
 * In-process worker. Polls Storage for sessions in `running` state whose
 * heartbeat is stale (or null), claims one at a time, and runs a turn.
 *
 * For M1 we deliberately keep the worker single-threaded — Postgres-level
 * concurrency control is handled by `setHeartbeat`. Multiple gateway
 * processes can run side-by-side; the heartbeat-claim guards against
 * double-execution.
 */
export function startWorker(
  storage: Storage,
  agentLoop: AgentLoop,
  config: WorkerConfig = {},
  sandbox?: Sandbox,
): RunningWorker {
  const pollIntervalMs = config.pollIntervalMs ?? 1_000;
  const heartbeatStaleMs = config.heartbeatStaleMs ?? 30_000;
  const reaperIntervalMs = config.reaperIntervalMs ?? 30_000;
  const lifecycleIntervalMs = config.lifecycleIntervalMs ?? 30_000;
  const idleTimeoutMs = config.workspaceIdleTimeoutMs ?? 5 * 60 * 1000;
  const archiveTimeoutMs = config.workspaceArchiveTimeoutMs ?? 24 * 60 * 60 * 1000;
  const destroyTimeoutMs = config.workspaceDestroyTimeoutMs ?? 7 * 24 * 60 * 60 * 1000;

  let running = true;
  let stopResolved = false;
  let stopWaitResolve: (() => void) | null = null;

  const sleep = (ms: number): Promise<void> =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      // unref so the timer doesn't keep the process alive; the loop's own
      // `running` flag controls shutdown.
      t.unref();
    });

  async function reaperLoop(): Promise<void> {
    while (running) {
      try {
        await storage.reapStaleSessions(heartbeatStaleMs * 2);
      } catch (e) {
        console.warn('[zuno/worker] reaper failed:', e instanceof Error ? e.message : String(e));
      }
      await sleep(reaperIntervalMs);
    }
  }

  async function workerLoop(): Promise<void> {
    while (running) {
      try {
        await tick();
      } catch (e) {
        console.warn('[zuno/worker] tick failed:', e instanceof Error ? e.message : String(e));
      }
      await sleep(pollIntervalMs);
    }
    if (stopWaitResolve !== null) {
      stopResolved = true;
      stopWaitResolve();
    }
  }

  async function tick(): Promise<void> {
    // Claim via reapStaleSessions: it returns sessions whose heartbeat is past
    // threshold and flips their state to worker_lost. The agent loop's runTurn
    // accepts worker_lost (and pending) as recoverable starting points, so we
    // can immediately re-run them. For sessions in running with a fresh
    // heartbeat, no claim — they're being executed by the same/another worker.
    const reaped = await storage.reapStaleSessions(heartbeatStaleMs);
    if (!reaped.isOk()) {
      console.warn('[zuno/worker] reapStaleSessions failed:', JSON.stringify(reaped.error));
      return;
    }
    if (reaped.value.length === 0) return;
    const target = reaped.value[0];
    if (target === undefined) return;
    console.warn(`[zuno/worker] claimed session=${String(target)} → runTurn`);
    try {
      const r = await agentLoop.runTurn({ sessionId: target });
      if (r.isOk()) {
        console.warn(
          `[zuno/worker] session=${String(target)} → outcome=${r.value.outcome.kind}` +
            (r.value.outcome.kind === 'failed' ? ` reason=${r.value.outcome.reason}` : ''),
        );
      } else {
        console.warn(
          `[zuno/worker] session=${String(target)} → runTurn err=${r.error.kind}` +
            ('reason' in r.error ? ` reason=${r.error.reason}` : ''),
        );
      }
    } catch (e) {
      console.error(
        `[zuno/worker] session=${String(target)} → runTurn THREW:`,
        e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e),
      );
    }
  }

  // Lifecycle janitor (#51). Drives sandbox state transitions on idle
  // thresholds: active → idle (set by the loop on turn completion) →
  // paused → archived → destroyed. Skipped entirely when no sandbox is
  // wired (e.g. legacy startWorker callers pre-#51 that didn't pass
  // one).
  async function lifecycleLoop(): Promise<void> {
    if (sandbox === undefined) return;
    while (running) {
      try {
        await runLifecycleJanitor(
          { storage, sandbox },
          {
            idleTimeoutMs,
            archiveTimeoutMs,
            destroyTimeoutMs,
          },
        );
      } catch (e) {
        console.warn(
          '[zuno/worker] lifecycle janitor failed:',
          e instanceof Error ? e.message : String(e),
        );
      }
      await sleep(lifecycleIntervalMs);
    }
  }

  void workerLoop();
  void reaperLoop();
  void lifecycleLoop();

  return {
    async stop(): Promise<void> {
      running = false;
      if (stopResolved) return;
      await new Promise<void>((resolve) => {
        stopWaitResolve = resolve;
      });
    },
  };
}

export async function runLifecycleJanitor(
  deps: JanitorDeps,
  config: LifecycleJanitorConfig,
): Promise<void> {
  const now = Date.now();
  const idleCutoff = new Date(now - config.idleTimeoutMs);
  const archiveCutoff = new Date(now - config.archiveTimeoutMs);
  const destroyCutoff = new Date(now - config.destroyTimeoutMs);

  const idle = await deps.storage.listSessionsByWorkspaceState('idle', idleCutoff);
  if (idle.isOk()) {
    for (const s of idle.value) await transitionToPaused(deps, s);
  }

  const paused = await deps.storage.listSessionsByWorkspaceState('paused', archiveCutoff);
  if (paused.isOk()) {
    for (const s of paused.value) await transitionToArchived(deps, s);
  }

  const archived = await deps.storage.listSessionsByWorkspaceState('archived', destroyCutoff);
  if (archived.isOk()) {
    for (const s of archived.value) await transitionToDestroyed(deps, s);
  }
}

async function transitionToPaused(deps: JanitorDeps, session: Session): Promise<void> {
  if (session.workingCopyId === null) {
    await deps.storage.setWorkspaceState(session.id, 'destroyed', null, null);
    return;
  }
  const start = Date.now();
  const r = await deps.sandbox.pauseWorkingCopy(session.workingCopyId);
  await emitLifecycle(deps.storage, session.id, 'pauseWorkingCopy', start, r.isOk());
  if (!r.isOk()) {
    if (r.error.kind === 'not_provisioned') {
      // The sandbox vendor (or our in-process Map after a gateway
      // restart) no longer knows this WC. Treat it as already gone:
      // flip the session to 'destroyed' + clear the WC ref so the next
      // user message provisions fresh, and stop respinning here every
      // janitor tick.
      await deps.storage.setWorkspaceState(session.id, 'destroyed', null, null);
      return;
    }
    console.warn(
      `[zuno/worker] pauseWorkingCopy failed for session=${String(session.id)}: ${sandboxReason(r.error)}`,
    );
    return;
  }
  await deps.storage.setWorkspaceState(session.id, 'paused');
}

async function transitionToArchived(deps: JanitorDeps, session: Session): Promise<void> {
  if (session.workingCopyId === null) {
    await deps.storage.setWorkspaceState(session.id, 'destroyed', null, null);
    return;
  }
  const start = Date.now();
  const r = await deps.sandbox.archiveWorkingCopy(session.workingCopyId);
  await emitLifecycle(deps.storage, session.id, 'archiveWorkingCopy', start, r.isOk());
  if (!r.isOk()) {
    if (r.error.kind === 'unsupported_operation') {
      // Sandbox impl doesn't support archive — collapse paused →
      // archived → destroyed into paused → destroyed directly.
      await transitionToDestroyed(deps, session);
      return;
    }
    if (r.error.kind === 'not_provisioned') {
      // Same self-heal as transitionToPaused — the WC is already gone
      // from the vendor's perspective, so just mark the session
      // 'destroyed' and move on.
      await deps.storage.setWorkspaceState(session.id, 'destroyed', null, null);
      return;
    }
    console.warn(
      `[zuno/worker] archiveWorkingCopy failed for session=${String(session.id)}: ${sandboxReason(r.error)}`,
    );
    return;
  }
  await deps.storage.setWorkspaceState(session.id, 'archived', String(r.value));
}

async function transitionToDestroyed(deps: JanitorDeps, session: Session): Promise<void> {
  if (session.workingCopyId !== null) {
    const start = Date.now();
    const r = await deps.sandbox.destroyWorkingCopy(session.workingCopyId);
    await emitLifecycle(deps.storage, session.id, 'destroyWorkingCopy', start, r.isOk());
    if (!r.isOk()) {
      console.warn(
        `[zuno/worker] destroyWorkingCopy failed for session=${String(session.id)}: ${sandboxReason(r.error)}`,
      );
      // Fall through — even on destroy failure we want to flip the
      // state so the janitor doesn't keep retrying. The sandbox vendor
      // can leak; we'll surface that in observability.
    }
  }
  await deps.storage.setWorkspaceState(session.id, 'destroyed', null, null);
}

async function emitLifecycle(
  storage: Storage,
  sessionId: Session['id'],
  op:
    | 'pauseWorkingCopy'
    | 'archiveWorkingCopy'
    | 'destroyWorkingCopy',
  startedAt: number,
  success: boolean,
): Promise<void> {
  try {
    await storage.appendEvent({
      sessionId,
      event: {
        kind: 'agent.run.lifecycle',
        payload: { op, durationMs: Date.now() - startedAt, success },
      },
    });
  } catch {
    // Telemetry must not break the janitor. Swallow.
  }
}

function sandboxReason(e: SandboxError): string {
  return `${e.kind}${'reason' in e ? ': ' + e.reason : ''}`;
}
