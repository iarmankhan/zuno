import type { Result } from 'neverthrow';
import type { OrgId, SessionId, Tool, UserId } from '@zuno-ai/shared';

export type MemoryError =
  | { readonly kind: 'over_limit'; readonly reason: string }
  | { readonly kind: 'threat_blocked'; readonly pattern: string }
  | { readonly kind: 'permission_denied'; readonly reason: string }
  | { readonly kind: 'not_found'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

export interface MemoryScope {
  readonly orgId: OrgId;
  readonly userId: UserId | null;
  /**
   * When set, the provider's `buildSystemPromptBlock` caches the rendered
   * snapshot for this session-id and returns the cached value on
   * subsequent calls (Hermes-pattern frozen snapshot — preserves prefix
   * cache; mid-session writes go to durable storage but don't mutate the
   * already-rendered prompt). When null, the provider always renders
   * fresh — useful for tests + one-shot callers.
   */
  readonly sessionId: SessionId | null;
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
