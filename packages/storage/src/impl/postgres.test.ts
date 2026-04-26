import { afterAll, beforeAll, describe } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runStorageConformance } from '../conformance/index.js';
import { applyMigrations } from './migrate.js';
import { createPostgresStorage } from './postgres.js';

describe('Postgres Storage', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    connectionString = container.getConnectionUri();
    await applyMigrations({ connectionString });
  }, 90_000);

  afterAll(async () => {
    if (container !== undefined) await container.stop();
  });

  runStorageConformance({
    create: async () => {
      const storage = createPostgresStorage({ connectionString });
      return {
        storage,
        teardown: async () => {
          const truncatePool = new Pool({ connectionString });
          try {
            await truncatePool.query(
              'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts CASCADE',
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
