import { z } from 'zod';

const EnvSchema = z
  .object({
    DATABASE_URL: z.string().min(1),
    BETTER_AUTH_SECRET: z.string().min(1),
    BETTER_AUTH_URL: z.string().url(),
    LANGFUSE_HOST: z.string().url().optional(),
    LANGFUSE_PUBLIC_KEY: z.string().min(1).optional(),
    LANGFUSE_SECRET_KEY: z.string().min(1).optional(),
    MODEL_PROVIDER: z
      .enum(['anthropic', 'anthropic-vertex', 'gemini-vertex', 'openai'])
      .default('anthropic'),
    MODEL_ID: z.string().min(1),
    // For 'anthropic' and 'openai': required.
    // For 'anthropic-vertex' and 'gemini-vertex': not used; auth via GCP creds.
    MODEL_API_KEY: z.string().min(1).optional(),
    // GCP creds for vertex providers.
    GCP_PROJECT: z.string().min(1).optional(),
    GCP_LOCATION: z.string().min(1).optional(),
    GCP_SERVICE_ACCOUNT_KEY: z.string().min(1).optional(),
    // Common Vertex naming used in other projects / CI systems.
    VERTEX_AI_PROJECT_ID: z.string().min(1).optional(),
    VERTEX_AI_LOCATION: z.string().min(1).optional(),
    VERTEX_AI_SERVICE_ACCOUNT_KEY: z.string().min(1).optional(),
    // OpenAI extras (Azure OpenAI / proxies).
    OPENAI_BASE_URL: z.string().url().optional(),
    OPENAI_ORG_ID: z.string().min(1).optional(),
    SANDBOX_KIND: z.enum(['local-docker', 'daytona', 'direct-system']).default('local-docker'),
    SANDBOX_BASE_IMAGE: z.string().default('node:22-bookworm'),
    DIRECT_SYSTEM_ROOT: z.string().optional(),
    DAYTONA_API_KEY: z.string().min(1).optional(),
    DAYTONA_API_URL: z.string().url().optional(),
    DAYTONA_NETWORK_ALLOWLIST: z.string().optional(),
    DAYTONA_AUTO_STOP_INTERVAL_MINUTES: z.coerce.number().int().positive().default(5),
    DAYTONA_AUTO_DELETE_INTERVAL_MINUTES: z.coerce.number().int().min(-1).optional(),
    // Strict allowlist of host env-var names that may pass through to the
    // sandbox. NOT a forwarder — only names listed here are forwarded.
    // Comma- or whitespace-separated, e.g. "HTTP_PROXY,NO_PROXY". Empty by
    // default: gateway secrets (DATABASE_URL, BETTER_AUTH_SECRET,
    // MODEL_API_KEY, etc.) MUST NEVER reach the sandbox.
    SANDBOX_ENV_PASSTHROUGH: z.string().default(''),
    // 32-byte AES-256-GCM key as 64 hex chars. Required to read/write
    // org_secrets; without it, the secrets endpoints and the
    // session-provisioning secret-fetch return `unavailable`.
    ZUNO_SECRET_ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex chars (32 bytes)')
      .optional(),
    CRON_INTERNAL_TOKEN: z.string().min(1),
    ZUNO_DEV_AUTH_BYPASS: z.string().optional(),

    // Sandbox lifecycle thresholds (#50). The lifecycle janitor (#51)
    // walks active → idle → paused → archived → destroyed by checking
    // `last_activity_at` against these. Defaults match the M2 brief:
    //   IDLE_TIMEOUT     5 min   — pause idle workspaces (cheap)
    //   ARCHIVE_TIMEOUT  24 hr   — move filesystem to cost-effective storage
    //   DESTROY_TIMEOUT  7 days  — fully destroy; future follow-up restores from messages only
    WORKSPACE_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(5 * 60 * 1000),
    WORKSPACE_ARCHIVE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(24 * 60 * 60 * 1000),
    WORKSPACE_DESTROY_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(7 * 24 * 60 * 60 * 1000),

    PORT: z.coerce.number().int().positive().default(8080),
  })
  .superRefine((env, ctx) => {
    if (env.MODEL_PROVIDER === 'anthropic' || env.MODEL_PROVIDER === 'openai') {
      if (env.MODEL_API_KEY === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MODEL_API_KEY'],
          message: `MODEL_API_KEY is required when MODEL_PROVIDER='${env.MODEL_PROVIDER}'`,
        });
      }
    }
    if (env.MODEL_PROVIDER === 'anthropic-vertex' || env.MODEL_PROVIDER === 'gemini-vertex') {
      if (firstNonEmpty(env.GCP_PROJECT, env.VERTEX_AI_PROJECT_ID) === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GCP_PROJECT'],
          message: `GCP_PROJECT or VERTEX_AI_PROJECT_ID is required when MODEL_PROVIDER='${env.MODEL_PROVIDER}'`,
        });
      }
      if (firstNonEmpty(env.GCP_LOCATION, env.VERTEX_AI_LOCATION) === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GCP_LOCATION'],
          message: `GCP_LOCATION or VERTEX_AI_LOCATION is required when MODEL_PROVIDER='${env.MODEL_PROVIDER}'`,
        });
      }
    }
    if (env.SANDBOX_KIND === 'daytona' && env.DAYTONA_API_KEY === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DAYTONA_API_KEY'],
        message: `DAYTONA_API_KEY is required when SANDBOX_KIND='daytona'`,
      });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

export function resolveVertexProject(env: Env): string | undefined {
  return firstNonEmpty(env.GCP_PROJECT, env.VERTEX_AI_PROJECT_ID);
}

export function resolveVertexLocation(env: Env): string | undefined {
  return firstNonEmpty(env.GCP_LOCATION, env.VERTEX_AI_LOCATION);
}

export function resolveVertexServiceAccountKey(env: Env): string | undefined {
  return firstNonEmpty(env.GCP_SERVICE_ACCOUNT_KEY, env.VERTEX_AI_SERVICE_ACCOUNT_KEY);
}

export function optionalNonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const normalized = optionalNonEmpty(value);
    if (normalized !== undefined) return normalized;
  }
  return undefined;
}
