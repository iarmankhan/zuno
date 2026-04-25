import type { AgentLoop } from '@zuno/agent-loop';
import type { Storage } from '@zuno/storage/interface';

export interface WorkerConfig {
  readonly pollIntervalMs?: number;
  readonly heartbeatStaleMs?: number;
  readonly reaperIntervalMs?: number;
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
): RunningWorker {
  const pollIntervalMs = config.pollIntervalMs ?? 1_000;
  const heartbeatStaleMs = config.heartbeatStaleMs ?? 30_000;
  const reaperIntervalMs = config.reaperIntervalMs ?? 30_000;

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
    if (reaped.isOk() && reaped.value.length > 0) {
      const target = reaped.value[0];
      if (target !== undefined) {
        await agentLoop.runTurn({ sessionId: target });
      }
    }
  }

  void workerLoop();
  void reaperLoop();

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
