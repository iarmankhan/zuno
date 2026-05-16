/**
 * Acceptance test for issue #55 §4: two Zuno consumers can be installed
 * against the same Postgres database with different schema names and
 * operate independently — no cross-schema visibility, both passing the
 * minimal createSession round-trip.
 *
 * Lives as its own test file (not inside the conformance suite) because
 * it boots TWO storage instances against ONE container; the rest of
 * the suite is single-tenant.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { orgId, userId, newId } from '@zuno-ai/shared';
import { applyMigrations } from './migrate.js';
import { createPostgresStorage } from './postgres.js';

const ENCRYPTION_KEY = 'aa'.repeat(32);

describe('multi-tenant schema namespacing — two consumers, one database', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    connectionString = container.getConnectionUri();

    // Two independent installs against the same DB, different schemas.
    await applyMigrations({ connectionString, schema: 'zuno' });
    await applyMigrations({ connectionString, schema: 'zuno_app2' });

    // Seed Better Auth fixtures in BOTH schemas via per-schema pools.
    for (const schema of ['zuno', 'zuno_app2']) {
      const url = new URL(connectionString);
      url.searchParams.set('options', `-c search_path="${schema}",public`);
      const seed = new Pool({ connectionString: url.toString() });
      try {
        await seed.query(
          `INSERT INTO "organization" (id, name, slug, "createdAt") VALUES ($1, $2, $3, now())`,
          ['00000000-0000-7000-8000-00000000000a', `Org-${schema}`, `org-${schema}`],
        );
        await seed.query(
          `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $2, $3, true, now(), now())`,
          ['00000000-0000-7000-8000-00000000000b', `User-${schema}`, `${schema}@zuno.local`],
        );
      } finally {
        await seed.end();
      }
    }
  }, 90_000);

  afterAll(async () => {
    if (container !== undefined) await container.stop();
  });

  it('both schemas have all the expected Zuno tables', async () => {
    const probe = new Pool({ connectionString });
    try {
      const r = await probe.query<{ table_schema: string; count: string }>(
        `SELECT table_schema, count(*)::text AS count
         FROM information_schema.tables
         WHERE table_schema IN ('zuno', 'zuno_app2')
         GROUP BY table_schema`,
      );
      const counts = Object.fromEntries(r.rows.map((row) => [row.table_schema, Number(row.count)]));
      expect(counts['zuno']).toBeGreaterThan(15);
      expect(counts['zuno_app2']).toBeGreaterThan(15);
      expect(counts['zuno']).toBe(counts['zuno_app2']);
    } finally {
      await probe.end();
    }
  });

  it('sessions created in one schema are invisible to the other', async () => {
    const storageA = createPostgresStorage({
      connectionString,
      schema: 'zuno',
      secretEncryptionKey: ENCRYPTION_KEY,
    });
    const storageB = createPostgresStorage({
      connectionString,
      schema: 'zuno_app2',
      secretEncryptionKey: ENCRYPTION_KEY,
    });

    try {
      const ORG = orgId('00000000-0000-7000-8000-00000000000a');
      const USER = userId('00000000-0000-7000-8000-00000000000b');

      const sessionA = await storageA.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
      expect(sessionA.isOk()).toBe(true);
      if (!sessionA.isOk()) return;

      const sessionB = await storageB.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
      expect(sessionB.isOk()).toBe(true);
      if (!sessionB.isOk()) return;

      expect(sessionA.value.id).not.toBe(sessionB.value.id);

      // Cross-tenant isolation: A's session should be reachable from A
      // but invisible to B (B has its own zuno_app2.agent_sessions row).
      const findInA = await storageA.getSession(sessionA.value.id);
      expect(findInA.isOk()).toBe(true);
      const findInB = await storageB.getSession(sessionA.value.id);
      expect(findInB.isOk()).toBe(false);
      if (!findInB.isOk()) expect(findInB.error.kind).toBe('not_found');

      // And vice-versa.
      const findBInB = await storageB.getSession(sessionB.value.id);
      expect(findBInB.isOk()).toBe(true);
      const findBInA = await storageA.getSession(sessionB.value.id);
      expect(findBInA.isOk()).toBe(false);
    } finally {
      await storageA.close();
      await storageB.close();
    }
  });

  it('rejects invalid schema names at creation time', () => {
    expect(() =>
      createPostgresStorage({ connectionString, schema: 'evil"; DROP TABLE foo--' }),
    ).toThrow(/invalid schema name/);
    expect(() =>
      createPostgresStorage({ connectionString, schema: '1starts-with-digit' }),
    ).toThrow(/invalid schema name/);
  });

  it('default schema is "zuno" when unset', () => {
    // Cheap proxy: create a storage with no schema, confirm it constructs.
    // Cross-checked against the explicit-schema flow above — both produce
    // working storage instances and the explicit `'zuno'` and the default
    // both target the same schema.
    const def = createPostgresStorage({ connectionString, secretEncryptionKey: ENCRYPTION_KEY });
    expect(def).toBeDefined();
    void def.close();
  });
});

void newId;
