import { z } from 'zod';

const EnvSchema = z.object({
  // Slack
  SLACK_BOT_TOKEN: z.string().min(1),
  SLACK_SIGNING_SECRET: z.string().min(1),
  SLACK_CLIENT_ID: z.string().min(1).optional(),
  SLACK_CLIENT_SECRET: z.string().min(1).optional(),

  // Storage — same DB as the api-gateway so chat threads + sessions
  // share one source of truth.
  DATABASE_URL: z.string().min(1),
  ZUNO_SECRET_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex chars (32 bytes)')
    .optional(),

  // api-gateway URL — the chat-bot proxies inbound user messages to it.
  GATEWAY_URL: z.string().url(),
  // Service-account API key the chat-bot uses to authenticate to the
  // gateway. Issued by an org admin via Better Auth's apiKey plugin.
  GATEWAY_SERVICE_ACCOUNT_TOKEN: z.string().min(1),

  PORT: z.coerce.number().int().positive().default(8081),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(
      `Invalid chat-bot environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  return parsed.data;
}
