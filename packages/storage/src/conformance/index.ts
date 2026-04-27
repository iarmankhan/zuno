import type { Storage } from '../interface/index.js';
import { runEventsConformance } from './events.js';
import { runSecretsConformance } from './secrets.js';
import { runSessionsMessagesConformance } from './sessions-messages.js';
import { runTasksReaperConformance } from './tasks-reaper.js';
import { runWorkspacesMemoryConformance } from './workspaces-memory.js';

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
}

export {
  runEventsConformance,
  runSecretsConformance,
  runSessionsMessagesConformance,
  runTasksReaperConformance,
  runWorkspacesMemoryConformance,
};
