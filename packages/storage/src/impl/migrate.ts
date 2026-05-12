import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { assertValidSchemaName, DEFAULT_SCHEMA, withSearchPath } from './postgres.js';

export interface ApplyMigrationsConfig {
  readonly connectionString: string;
  readonly migrationsFolder?: string;
  /**
   * Postgres schema to materialize all Zuno tables under. Defaults to
   * `'zuno'`. Created with `CREATE SCHEMA IF NOT EXISTS` before drizzle's
   * migrator runs; the per-consumer migrations tracking table
   * (`__drizzle_migrations`) lands in the same schema, so two consumers
   * using `'zuno'` + `'zuno_app2'` on one database track their own
   * migration state independently.
   */
  readonly schema?: string;
}

export async function applyMigrations(config: ApplyMigrationsConfig): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const folder = config.migrationsFolder ?? resolve(here, '..', '..', 'migrations');
  const schema = config.schema ?? DEFAULT_SCHEMA;
  assertValidSchemaName(schema);
  // CREATE SCHEMA must land BEFORE any pool with `search_path=zuno`
  // tries to connect — Postgres rejects setting search_path to a
  // schema that doesn't exist. Bootstrap pool has no search_path
  // override; we only use it to create the schema, then close it.
  const bootstrapPool = new Pool({ connectionString: config.connectionString });
  try {
    await bootstrapPool.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  } finally {
    await bootstrapPool.end();
  }
  const pool = new Pool({ connectionString: withSearchPath(config.connectionString, schema) });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: folder, migrationsSchema: schema });
  } finally {
    await pool.end();
  }
}

/**
 * Public-API alias matching the SDK's documented surface
 * (`runMigrations` per `issues/55-publish-zuno-as-embeddable-sdk-package.md`
 * §4). Same behavior as `applyMigrations`; renamed for the consumer-
 * facing API.
 */
export const runMigrations = applyMigrations;
