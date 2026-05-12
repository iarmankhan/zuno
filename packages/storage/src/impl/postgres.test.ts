import { afterAll, beforeAll, describe } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runStorageConformance } from '../conformance/index.js';
import { applyMigrations } from './migrate.js';
import { createPostgresStorage } from './postgres.js';

// Conformance-only test key. NOT a real secret; the value is meaningless
// outside the test process. 32 bytes of `aa` as hex.
const TEST_ENCRYPTION_KEY = 'aa'.repeat(32);

describe('Postgres Storage', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    connectionString = container.getConnectionUri();
    await applyMigrations({ connectionString });
    // Seed the user/org rows the conformance fixtures expect. Migration
    // 0004 already inserts the dev sentinels (org=...002, user=...001);
    // these are the additional fixture UUIDs the conformance suites use.
    // Zuno tables live under the `zuno` schema after applyMigrations.
    // Bake search_path into this seed pool's URL so bare-named INSERTs
    // find them. URL `options` is race-free; a `pool.on('connect')`
    // listener fires async and can lose the first query.
    const seedUrl = new URL(connectionString);
    seedUrl.searchParams.set('options', `-c search_path="zuno",public`);
    const seedPool = new Pool({ connectionString: seedUrl.toString() });
    try {
      await seedPool.query(
        `INSERT INTO "organization" ("id", "name", "slug", "createdAt")
         VALUES
           ('00000000-0000-7000-8000-000000000001', 'Test Org A', 'test-org-a', now()),
           ('00000000-0000-7000-8000-000000000a01', 'Secrets Org A', 'secrets-org-a', now()),
           ('00000000-0000-7000-8000-000000000a02', 'Secrets Org B', 'secrets-org-b', now()),
           ('00000000-0000-7000-8000-000000000401', 'Chat Threads Org', 'chat-threads-org', now()),
           ('00000000-0000-7000-8000-000000000501', 'Workspace Lifecycle Org', 'workspace-lifecycle-org', now())
         ON CONFLICT ("id") DO NOTHING`,
      );
      await seedPool.query(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
         VALUES
           ('00000000-0000-7000-8000-000000000002', 'Test User Conformance', 'conformance@zuno.local', true, now(), now()),
           ('00000000-0000-7000-8000-000000000010', 'Test User A', 'a@zuno.local', true, now(), now()),
           ('00000000-0000-7000-8000-000000000011', 'Test User B', 'b@zuno.local', true, now(), now()),
           ('00000000-0000-7000-8000-000000000a10', 'Secrets User A', 'secrets-a@zuno.local', true, now(), now()),
           ('00000000-0000-7000-8000-000000000402', 'Chat Threads User', 'chat-threads@zuno.local', true, now(), now()),
           ('00000000-0000-7000-8000-000000000502', 'Workspace Lifecycle User', 'wsl@zuno.local', true, now(), now())
         ON CONFLICT ("id") DO NOTHING`,
      );
    } finally {
      await seedPool.end();
    }
  }, 90_000);

  afterAll(async () => {
    if (container !== undefined) await container.stop();
  });

  runStorageConformance({
    create: async () => {
      const storage = createPostgresStorage({
        connectionString,
        secretEncryptionKey: TEST_ENCRYPTION_KEY,
      });
      return {
        storage,
        teardown: async () => {
          // Same search_path treatment as the seed pool — TRUNCATE is
          // bare-named, so the pool needs `search_path=zuno,public` to
          // resolve the tables.
          const truncUrl = new URL(connectionString);
          truncUrl.searchParams.set('options', `-c search_path="zuno",public`);
          const truncatePool = new Pool({ connectionString: truncUrl.toString() });
          try {
            await truncatePool.query(
              'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts, org_secrets, chat_thread_session_map CASCADE',
            );
          } finally {
            await truncatePool.end();
          }
          await storage.close();
        },
      };
    },
  });
});
