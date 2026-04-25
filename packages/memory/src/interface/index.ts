import type { Result } from 'neverthrow';
import type { OrgId, Tool, UserId } from '@zuno/shared';

export type MemoryError =
  | { readonly kind: 'over_limit'; readonly reason: string }
  | { readonly kind: 'threat_blocked'; readonly pattern: string }
  | { readonly kind: 'permission_denied'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

export interface MemoryScope {
  readonly orgId: OrgId;
  readonly userId: UserId | null;
}

export interface SyncTurnInput {
  readonly userMessage: string;
  readonly assistantMessage: string;
}

export interface MemoryProvider {
  readonly name: string;
  buildSystemPromptBlock(scope: MemoryScope): Promise<Result<string, MemoryError>>;
  prefetch(scope: MemoryScope, query: string): Promise<Result<string, MemoryError>>;
  syncTurn(scope: MemoryScope, input: SyncTurnInput): Promise<Result<void, MemoryError>>;
  toolDefinitions(): readonly Tool[];
  handleToolCall(name: string, args: unknown, scope: MemoryScope): Promise<Result<unknown, MemoryError>>;
}
