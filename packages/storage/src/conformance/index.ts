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

export interface ConformanceFactory {
  create(): Promise<ConformanceContext>;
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
