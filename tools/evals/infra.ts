import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import type { Sandbox } from '@zuno-ai/sandbox/interface';
import type { Storage } from '@zuno-ai/storage/interface';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { JudgeModelConfig, RunnerConfig } from './types.js';

export interface BootedJudgeModel {
  readonly id: string;
  readonly provider: JudgeModelConfig['provider'];
  readonly modelId: string;
  readonly model: LanguageModelV3;
  readonly costPerMTokensIn: number;
  readonly costPerMTokensOut: number;
}

export interface BootedInfra {
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly model: LanguageModelV3;
  readonly judgeModels: readonly BootedJudgeModel[];
  readonly tokenAdapter: ReturnType<typeof import('../../apps/api-gateway/src/token-adapter-factory.js').createTokenAdapter>;
  readonly stop: () => Promise<void>;
}

/**
 * Boot Postgres + sandbox + the agent + judge models. The runner owns the
 * lifecycle; callers `await infra.stop()` in a finally block.
 *
 * Late-imported so .env values are visible to api-gateway's env loader.
 */
export async function bootInfra(config: RunnerConfig): Promise<BootedInfra> {
  const { applyMigrations, createPostgresStorage } = await import('@zuno-ai/storage');
  const { createDockerSandbox } = await import('@zuno-ai/sandbox-local-docker');
  const { DEV_ORG_ID, DEV_USER_ID } = await import('@zuno-ai/auth');
  const modelFactories = await import('../../apps/api-gateway/src/model-factories.js');
  const tokenFactory = await import('../../apps/api-gateway/src/token-adapter-factory.js');

  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer(
    'postgres:16-alpine',
  ).start();
  const connectionString = container.getConnectionUri();

  await applyMigrations({ connectionString });
  const seedPool = new Pool({ connectionString });
  try {
    await seedPool.query(
      `INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES ($1, 'Eval Org', 'eval-org', now()) ON CONFLICT DO NOTHING`,
      [DEV_ORG_ID],
    );
    await seedPool.query(
      `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES ($1, 'Eval User', 'eval@zuno.local', true, now(), now()) ON CONFLICT DO NOTHING`,
      [DEV_USER_ID],
    );
  } finally {
    await seedPool.end();
  }

  const storage = createPostgresStorage({ connectionString });

  const sandboxKind = process.env['SANDBOX_KIND'] ?? 'local-docker';
  const baseImage = process.env['SANDBOX_BASE_IMAGE'] ?? 'node:22-bookworm';
  // Lazy-import sandbox-daytona only when actually needed — the package
  // isn't a root devDep, so an unconditional import would fail resolution
  // for local-docker users.
  const sandbox: Sandbox =
    sandboxKind === 'daytona'
      ? await (async () => {
          const { createDaytonaSandbox } = await import('@zuno-ai/sandbox-daytona');
          return createDaytonaSandbox({
            apiKey: requireEnv('DAYTONA_API_KEY', 'SANDBOX_KIND=daytona'),
            ...(process.env['DAYTONA_API_URL'] !== undefined
              ? { apiUrl: process.env['DAYTONA_API_URL'] }
              : {}),
            defaultImage: baseImage,
            autoStopIntervalMinutes: 5,
            autoDeleteIntervalMinutes: 10,
            ...(optionalNonEmptyEnv('DAYTONA_NETWORK_ALLOWLIST') !== undefined
              ? { networkAllowList: optionalNonEmptyEnv('DAYTONA_NETWORK_ALLOWLIST') }
              : {}),
          });
        })()
      : createDockerSandbox({ baseImage });

  const model = composeModel(modelFactories, config.modelProvider, config.modelId, config.modelApiKey);
  const judgeModels = config.judgePanel.map((judge) => ({
    id: judge.id,
    provider: judge.provider,
    modelId: judge.modelId,
    model: composeModel(modelFactories, judge.provider, judge.modelId, judge.apiKey),
    costPerMTokensIn: judge.costPerMTokensIn,
    costPerMTokensOut: judge.costPerMTokensOut,
  }));
  const tokenAdapter = tokenFactory.createTokenAdapter(config.modelProvider, config.modelId);

  return {
    storage,
    sandbox,
    model,
    judgeModels,
    tokenAdapter,
    stop: async () => {
      await storage.close();
      await container.stop();
    },
  };
}

type ModelFactories = typeof import('../../apps/api-gateway/src/model-factories.js');

function composeModel(
  modelFactories: ModelFactories,
  provider: RunnerConfig['modelProvider'],
  modelId: string,
  apiKey: string | undefined,
): LanguageModelV3 {
  switch (provider) {
    case 'anthropic': {
      if (apiKey === undefined) throw new Error('MODEL_API_KEY required for anthropic');
      return modelFactories.createAnthropicModel({ modelId, apiKey });
    }
    case 'openai': {
      if (apiKey === undefined) throw new Error('MODEL_API_KEY required for openai');
      return modelFactories.createOpenAIModel({ modelId, apiKey });
    }
    case 'anthropic-vertex':
    case 'gemini-vertex': {
      const project =
        envOrAlias('GCP_PROJECT', 'VERTEX_AI_PROJECT_ID') ??
        missingEnv('GCP_PROJECT or VERTEX_AI_PROJECT_ID', `MODEL_PROVIDER=${provider}`);
      const location =
        envOrAlias('GCP_LOCATION', 'VERTEX_AI_LOCATION') ??
        missingEnv('GCP_LOCATION or VERTEX_AI_LOCATION', `MODEL_PROVIDER=${provider}`);
      const factory =
        provider === 'anthropic-vertex'
          ? modelFactories.createAnthropicVertexModel
          : modelFactories.createGeminiVertexModel;
      return factory({
        modelId,
        project,
        location,
        ...(envOrAlias('GCP_SERVICE_ACCOUNT_KEY', 'VERTEX_AI_SERVICE_ACCOUNT_KEY') !== undefined
          ? { serviceAccountKey: envOrAlias('GCP_SERVICE_ACCOUNT_KEY', 'VERTEX_AI_SERVICE_ACCOUNT_KEY') }
          : {}),
      });
    }
  }
}

function requireEnv(name: string, ctx: string): string {
  const v = process.env[name];
  if (v === undefined || v.length === 0) {
    throw new Error(`${name} is required (${ctx})`);
  }
  return v;
}

function optionalNonEmptyEnv(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function envOrAlias(name: string, alias: string): string | undefined {
  return optionalNonEmptyEnv(name) ?? optionalNonEmptyEnv(alias);
}

function missingEnv(name: string, ctx: string): never {
  throw new Error(`${name} is required (${ctx})`);
}
