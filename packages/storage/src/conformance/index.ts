import type { Storage } from '../interface/index.js';
import { runEventsConformance } from './events.js';
import { runSessionsMessagesConformance } from './sessions-messages.js';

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
  // Future sub-suites land here as their tickets ship:
  // - runTasksReaperConformance(factory)   — issue #06
}

export { runEventsConformance, runSessionsMessagesConformance };
