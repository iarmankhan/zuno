import type { Storage } from '../interface/index.js';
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
  // Future sub-suites land here as their tickets ship:
  // - runEventsConformance(factory)        — issue #05
  // - runTasksReaperConformance(factory)   — issue #06
}

export { runSessionsMessagesConformance };
