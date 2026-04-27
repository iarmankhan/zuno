// In-memory `StateAdapter` for the Vercel Chat SDK.
//
// Scope: M2 PoC and local development. Holds thread subscriptions, locks,
// queues, and the SDK's per-thread cached state in-process. Single-replica
// only — running multiple chat-bot replicas requires a shared state store
// (Postgres / Redis). When that lands, swap this implementation; the Chat
// SDK only depends on the `StateAdapter` interface.
//
// Implements every method the SDK requires; values that aren't tied to
// the lifetime of a single process (subscription persistence across
// restarts) are documented as M2 limitations.

import type { Lock, QueueEntry, StateAdapter } from 'chat';

interface CacheEntry {
  readonly value: unknown;
  readonly expiresAt: number;
}

interface ListEntry {
  readonly values: unknown[];
  readonly maxLength: number;
  expiresAt: number;
}

export function createInMemoryStateAdapter(): StateAdapter {
  const cache = new Map<string, CacheEntry>();
  const lists = new Map<string, ListEntry>();
  const locks = new Map<string, Lock>();
  const queues = new Map<string, QueueEntry[]>();
  const subscriptions = new Set<string>();

  function purge(now: number): void {
    for (const [k, v] of cache) if (v.expiresAt <= now) cache.delete(k);
    for (const [k, v] of lists) if (v.expiresAt <= now) lists.delete(k);
    for (const [k, v] of locks) if (v.expiresAt <= now) locks.delete(k);
  }

  function nextLockToken(): string {
    return `lock-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
  }

  return {
    connect: () => Promise.resolve(),
    disconnect: () => Promise.resolve(),

    async acquireLock(threadId: string, ttlMs: number): Promise<Lock | null> {
      const now = Date.now();
      purge(now);
      if (locks.has(threadId)) return null;
      const lock: Lock = { expiresAt: now + ttlMs, threadId, token: nextLockToken() };
      locks.set(threadId, lock);
      return lock;
    },

    async releaseLock(lock: Lock): Promise<void> {
      const current = locks.get(lock.threadId);
      if (current?.token === lock.token) locks.delete(lock.threadId);
    },

    async forceReleaseLock(threadId: string): Promise<void> {
      locks.delete(threadId);
    },

    async extendLock(lock: Lock, ttlMs: number): Promise<boolean> {
      const current = locks.get(lock.threadId);
      if (current?.token !== lock.token) return false;
      locks.set(lock.threadId, { ...current, expiresAt: Date.now() + ttlMs });
      return true;
    },

    // The StateAdapter interface declares `get<T>(key)` and `set<T>(...)`
    // as generics where the caller picks T but the impl stores unknown.
    // Type-erased Map storage cannot satisfy that contract without an
    // `as` cast — scoped lint override allows this single file.
    async get<T = unknown>(key: string): Promise<T | null> {
      const now = Date.now();
      const e = cache.get(key);
      if (e === undefined) return null;
      if (e.expiresAt <= now) {
        cache.delete(key);
        return null;
      }
      return e.value as T;
    },

    async set<T = unknown>(key: string, value: T, ttlMs?: number): Promise<void> {
      cache.set(key, {
        value,
        expiresAt: ttlMs === undefined ? Number.MAX_SAFE_INTEGER : Date.now() + ttlMs,
      });
    },

    async setIfNotExists(key: string, value: unknown, ttlMs?: number): Promise<boolean> {
      const now = Date.now();
      const e = cache.get(key);
      if (e !== undefined && e.expiresAt > now) return false;
      cache.set(key, {
        value,
        expiresAt: ttlMs === undefined ? Number.MAX_SAFE_INTEGER : now + ttlMs,
      });
      return true;
    },

    async delete(key: string): Promise<void> {
      cache.delete(key);
      lists.delete(key);
    },

    async appendToList(
      key: string,
      value: unknown,
      options?: { readonly maxLength?: number; readonly ttlMs?: number },
    ): Promise<void> {
      const ttlMs = options?.ttlMs ?? 7 * 24 * 60 * 60 * 1000;
      const maxLength = options?.maxLength ?? 100;
      const existing = lists.get(key);
      const values = existing === undefined ? [] : [...existing.values];
      values.push(value);
      while (values.length > maxLength) values.shift();
      lists.set(key, { values, maxLength, expiresAt: Date.now() + ttlMs });
    },

    async getList<T = unknown>(key: string): Promise<T[]> {
      const e = lists.get(key);
      if (e === undefined || e.expiresAt <= Date.now()) return [];
      return [...(e.values as T[])];
    },

    async enqueue(threadId: string, entry: QueueEntry, maxSize: number): Promise<number> {
      const q = queues.get(threadId) ?? [];
      q.push(entry);
      while (q.length > maxSize) q.shift();
      queues.set(threadId, q);
      return q.length;
    },

    async dequeue(threadId: string): Promise<QueueEntry | null> {
      const q = queues.get(threadId);
      if (q === undefined || q.length === 0) return null;
      const head = q.shift();
      if (q.length === 0) queues.delete(threadId);
      return head ?? null;
    },

    async queueDepth(threadId: string): Promise<number> {
      return queues.get(threadId)?.length ?? 0;
    },

    async subscribe(threadId: string): Promise<void> {
      subscriptions.add(threadId);
    },

    async unsubscribe(threadId: string): Promise<void> {
      subscriptions.delete(threadId);
    },

    async isSubscribed(threadId: string): Promise<boolean> {
      return subscriptions.has(threadId);
    },
  };
}
