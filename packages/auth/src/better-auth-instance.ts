import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { betterAuth } from 'better-auth';
import { apiKey, bearer, organization } from 'better-auth/plugins';

export interface BetterAuthInstanceConfig {
  readonly secret: string;
  readonly baseURL: string;
  readonly databaseUrl: string;
  /**
   * Postgres schema housing Better Auth's tables. Must match the
   * `schema` passed to `createPostgresStorage` — BA migrations land in
   * the same per-consumer schema as the rest of the Zuno tables.
   * Defaults to `'zuno'`.
   */
  readonly schema?: string;
}

const POSTGRES_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/**
 * Build the Better Auth instance for the api-gateway.
 *
 * Plugins wired (M2 scope per issues/27):
 * - email/password (built-in)
 * - organization plugin
 * - apiKey plugin
 *
 * SSO/OIDC is descoped to M3 at user direction.
 *
 * IDs are UUIDs (`advanced.database.generateId`) so Better Auth's primary
 * keys plug directly into our branded UserId / OrgId types and FK from
 * agent_sessions.actor_id, etc., without an indirection column.
 */
/**
 * The wrapped Better Auth instance. Adds an idempotent `close()` to dispose
 * the pg pool the instance was constructed with — tests call this in
 * `afterAll` so testcontainers teardown doesn't trigger a "terminating
 * connection" unhandled exception.
 */
export type BetterAuthInstance = ReturnType<typeof createBetterAuthInstance>;

export function createBetterAuthInstance(config: BetterAuthInstanceConfig) {
  const schema = config.schema ?? 'zuno';
  if (!POSTGRES_IDENT_RE.test(schema)) {
    throw new Error(
      `invalid schema name "${schema}": must match ${String(POSTGRES_IDENT_RE)} (Postgres unquoted-identifier shape)`,
    );
  }
  // Bake `search_path` into the URL `options` parameter so Postgres
  // applies it at connection-establish time (race-free vs. a
  // `pool.on('connect')` listener). Better Auth's tables live in the
  // consumer's Zuno schema via the storage migrations, so without
  // this BA's queries would miss them entirely.
  const url = new URL(config.databaseUrl);
  url.searchParams.set('options', `-c search_path="${schema}",public`);
  const pool = new Pool({ connectionString: url.toString() });
  const auth = betterAuth({
    database: pool,
    secret: config.secret,
    baseURL: config.baseURL,
    advanced: {
      database: {
        generateId: () => randomUUID(),
      },
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
    },
    plugins: [bearer(), organization(), apiKey({ enableMetadata: true })],
  });
  let closed = false;
  return Object.assign(auth, {
    close: async (): Promise<void> => {
      if (closed) return;
      closed = true;
      await pool.end();
    },
  });
}
