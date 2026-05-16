import type { Storage } from '../interface/index.js';
import { runChatThreadsConformance } from './chat-threads.js';
import { runEventsConformance } from './events.js';
import { runSecretsConformance } from './secrets.js';
import { runSessionsMessagesConformance } from './sessions-messages.js';
import { runTasksReaperConformance } from './tasks-reaper.js';
import { runWorkspacesMemoryConformance } from './workspaces-memory.js';
import { runWorkspaceLifecycleConformance } from './workspace-lifecycle.js';

export interface ConformanceContext {
  readonly storage: Storage;
  readonly teardown: () => Promise<void>;
}

/**
 * Backend identifier passed to conformance suites so individual test
 * cases that exercise Postgres-specific behavior (FK constraints,
 * transactional rollback) can be skipped against the in-memory backend,
 * whose use case (dev/hello-world) doesn't promise those guarantees.
 */
export type ConformanceBackend = 'postgres' | 'memory';

export interface ConformanceFactory {
  create(): Promise<ConformanceContext>;
  /** Defaults to 'postgres' for back-compat with the existing test entrypoint. */
  readonly backend?: ConformanceBackend;
}

export function runStorageConformance(factory: ConformanceFactory): void {
  runSessionsMessagesConformance(factory);
  runEventsConformance(factory);
  runTasksReaperConformance(factory);
  runWorkspacesMemoryConformance(factory);
  runSecretsConformance(factory);
  runChatThreadsConformance(factory);
  runWorkspaceLifecycleConformance(factory);
}

export {
  runChatThreadsConformance,
  runEventsConformance,
  runSecretsConformance,
  runSessionsMessagesConformance,
  runTasksReaperConformance,
  runWorkspaceLifecycleConformance,
  runWorkspacesMemoryConformance,
};
