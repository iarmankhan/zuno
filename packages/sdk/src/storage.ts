/**
 * Storage subpath — re-exports from `@zuno-ai/storage` so embedded callers
 * don't have to take a separate workspace dep just to access the
 * `Storage` interface, `applyMigrations`, or `createPostgresStorage`.
 */
export * from '@zuno-ai/storage';
export type * from '@zuno-ai/storage/interface';
