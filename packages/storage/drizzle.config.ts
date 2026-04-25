import type { Config } from 'drizzle-kit';

export default {
  schema: './src/impl/schema.ts',
  out: './migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/zuno',
  },
} satisfies Config;
