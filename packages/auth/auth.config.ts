// Config used by `@better-auth/cli generate` for schema introspection.
// Same plugins as the runtime instance; the database connection here is
// pulled from BETTER_AUTH_DATABASE_URL at CLI-load time (set by
// tools/generate-better-auth-schema.ts which boots testcontainers Postgres
// before invoking the CLI).
import { Pool } from 'pg';
import { betterAuth } from 'better-auth';
import { apiKey, organization } from 'better-auth/plugins';

const databaseUrl = process.env['BETTER_AUTH_DATABASE_URL'] ?? '';
if (databaseUrl.length === 0) {
  throw new Error(
    'BETTER_AUTH_DATABASE_URL must be set when invoking @better-auth/cli generate (use pnpm gen:auth-schema)',
  );
}

export const auth = betterAuth({
  database: new Pool({ connectionString: databaseUrl }),
  secret: 'cli-only-stub-secret',
  baseURL: 'http://localhost',
  advanced: {
    database: {
      generateId: () => 'cli-only-stub-id',
    },
  },
  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
  },
  plugins: [organization(), apiKey()],
});
