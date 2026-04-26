import { z } from 'zod';

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(1),
  BETTER_AUTH_URL: z.string().url(),
  LANGFUSE_HOST: z.string().url().optional(),
  LANGFUSE_PUBLIC_KEY: z.string().min(1).optional(),
  LANGFUSE_SECRET_KEY: z.string().min(1).optional(),
  MODEL_PROVIDER: z.enum(['anthropic']).default('anthropic'),
  MODEL_ID: z.string().min(1),
  MODEL_API_KEY: z.string().min(1),
  SANDBOX_KIND: z.enum(['local-docker']).default('local-docker'),
  SANDBOX_BASE_IMAGE: z.string().default('node:22-bookworm'),
  CRON_INTERNAL_TOKEN: z.string().min(1),
  ZUNO_DEV_AUTH_BYPASS: z.string().optional(),
  PORT: z.coerce.number().int().positive().default(8080),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}
