#!/usr/bin/env tsx
/**
 * One-shot Better Auth schema generator.
 *
 * Boots a throwaway Postgres via testcontainers, points
 * `@better-auth/cli generate` at it (the CLI requires a live DB to
 * introspect), captures the SQL, and writes it to a fresh drizzle
 * migration under packages/storage/migrations/.
 *
 * Run via: `pnpm gen:auth-schema`
 *
 * The CLI is interactive by default — we pass `--yes` and a `--output`
 * path to a temp file, then move the contents into the migration.
 */
import { execSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const AUTH_PKG = join(REPO_ROOT, 'packages', 'auth');
const MIGRATIONS_DIR = join(REPO_ROOT, 'packages', 'storage', 'migrations');
const MIGRATION_TAG = '0003_better_auth';
const MIGRATION_PATH = join(MIGRATIONS_DIR, `${MIGRATION_TAG}.sql`);
const JOURNAL_PATH = join(MIGRATIONS_DIR, 'meta', '_journal.json');

interface JournalEntry {
  readonly idx: number;
  readonly version: string;
  readonly when: number;
  readonly tag: string;
  readonly breakpoints: boolean;
}

interface Journal {
  readonly version: string;
  readonly dialect: string;
  readonly entries: readonly JournalEntry[];
}

function readJournal(): Journal {
  const raw: unknown = JSON.parse(readFileSync(JOURNAL_PATH, 'utf8'));
  if (raw === null || typeof raw !== 'object') {
    throw new Error('journal is not an object');
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj['version'] !== 'string' ||
    typeof obj['dialect'] !== 'string' ||
    !Array.isArray(obj['entries'])
  ) {
    throw new Error('journal missing required fields');
  }
  return {
    version: obj['version'],
    dialect: obj['dialect'],
    entries: obj['entries'].map(parseEntry),
  };
}

function parseEntry(raw: unknown): JournalEntry {
  if (raw === null || typeof raw !== 'object') throw new Error('entry not object');
  const r = raw as Record<string, unknown>;
  if (
    typeof r['idx'] !== 'number' ||
    typeof r['version'] !== 'string' ||
    typeof r['when'] !== 'number' ||
    typeof r['tag'] !== 'string' ||
    typeof r['breakpoints'] !== 'boolean'
  ) {
    throw new Error('journal entry missing required fields');
  }
  return {
    idx: r['idx'],
    version: r['version'],
    when: r['when'],
    tag: r['tag'],
    breakpoints: r['breakpoints'],
  };
}

async function main(): Promise<void> {
  console.warn('[gen:auth-schema] Starting testcontainers Postgres…');
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const connectionString = container.getConnectionUri();
  console.warn(`[gen:auth-schema] Postgres up at ${connectionString}`);

  const tmp = mkdtempSync(join(tmpdir(), 'zuno-auth-schema-'));
  const cliOutput = join(tmp, 'schema.sql');

  try {
    console.warn('[gen:auth-schema] Running @better-auth/cli generate…');
    execSync(
      `npx @better-auth/cli@1.4.22 generate --config auth.config.ts --output ${cliOutput} --yes`,
      {
        cwd: AUTH_PKG,
        stdio: 'inherit',
        env: {
          ...process.env,
          BETTER_AUTH_DATABASE_URL: connectionString,
        },
      },
    );

    if (!existsSync(cliOutput)) {
      throw new Error(`CLI did not produce ${cliOutput}`);
    }
    const sql = readFileSync(cliOutput, 'utf8');
    if (sql.trim().length === 0) {
      throw new Error('CLI produced empty schema');
    }

    const header = `-- Better Auth schema (generated via tools/generate-better-auth-schema.ts).
-- Wires email/password + organization + apiKey plugins per #27.
-- Re-generate after Better Auth version bumps via: pnpm gen:auth-schema

`;
    writeFileSync(MIGRATION_PATH, header + sql, 'utf8');
    console.warn(`[gen:auth-schema] Wrote ${MIGRATION_PATH}`);

    const journal = readJournal();
    const alreadyEntry = journal.entries.find((e) => e.tag === MIGRATION_TAG);
    if (alreadyEntry === undefined) {
      const nextIdx = journal.entries.length;
      const newEntry: JournalEntry = {
        idx: nextIdx,
        version: '7',
        when: Date.now(),
        tag: MIGRATION_TAG,
        breakpoints: true,
      };
      const updated: Journal = {
        ...journal,
        entries: [...journal.entries, newEntry],
      };
      writeFileSync(JOURNAL_PATH, JSON.stringify(updated, null, 2) + '\n', 'utf8');
      console.warn(`[gen:auth-schema] Appended ${MIGRATION_TAG} to journal`);
    } else {
      console.warn(`[gen:auth-schema] ${MIGRATION_TAG} already in journal — left untouched`);
    }
  } finally {
    console.warn('[gen:auth-schema] Stopping Postgres…');
    await container.stop();
  }
}

main().catch((e: unknown) => {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(`[gen:auth-schema] FAILED: ${msg}`);
  process.exit(1);
});
