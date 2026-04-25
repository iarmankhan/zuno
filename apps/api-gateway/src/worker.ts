import type { Storage } from '@zuno/storage/interface';
import type { AgentLoop } from '@zuno/agent-loop';

export interface WorkerConfig {
  readonly pollIntervalMs: number;
  readonly heartbeatStaleMs: number;
}

export function startWorker(_storage: Storage, _agentLoop: AgentLoop, _config: WorkerConfig): { stop(): void } {
  return { stop() {} };
}
