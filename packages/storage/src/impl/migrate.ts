import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

export interface ApplyMigrationsConfig {
  readonly connectionString: string;
  readonly migrationsFolder?: string;
}

export async function applyMigrations(config: ApplyMigrationsConfig): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url));
  const folder = config.migrationsFolder ?? resolve(here, '..', '..', 'migrations');
  const pool = new Pool({ connectionString: config.connectionString });
  const db = drizzle(pool);
  try {
    await migrate(db, { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}
