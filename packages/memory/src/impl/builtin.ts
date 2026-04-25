import { ok, type Result } from 'neverthrow';
import type { Storage } from '@zuno/storage/interface';
import type { MemoryError, MemoryProvider, MemoryScope, SyncTurnInput } from '../interface/index.js';

export interface BuiltinMemoryConfig {
  readonly userCharLimit?: number;
  readonly orgCharLimit?: number;
}

export function createBuiltinMemory(_storage: Storage, _config?: BuiltinMemoryConfig): MemoryProvider {
  return {
    name: 'builtin',
    async buildSystemPromptBlock(_scope: MemoryScope): Promise<Result<string, MemoryError>> {
      return ok('');
    },
    async prefetch(_scope: MemoryScope, _query: string): Promise<Result<string, MemoryError>> {
      return ok('');
    },
    async syncTurn(_scope: MemoryScope, _input: SyncTurnInput): Promise<Result<void, MemoryError>> {
      return ok(undefined);
    },
    toolDefinitions() {
      return [];
    },
    async handleToolCall(name: string, _args: unknown, _scope: MemoryScope): Promise<Result<unknown, MemoryError>> {
      throw new Error(`builtin memory does not yet handle tool ${name} (M1 stub)`);
    },
  };
}
