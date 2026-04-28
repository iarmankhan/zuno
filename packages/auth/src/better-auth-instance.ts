import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { betterAuth } from 'better-auth';
import { apiKey, bearer, organization } from 'better-auth/plugins';

export interface BetterAuthInstanceConfig {
  readonly secret: string;
  readonly baseURL: string;
  readonly databaseUrl: string;
}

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
  const pool = new Pool({ connectionString: config.databaseUrl });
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
