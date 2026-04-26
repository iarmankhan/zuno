import {
  createAgentLoop,
  createAnthropicModel,
  createAnthropicVertexModel,
  createGeminiVertexModel,
  createOpenAIModel,
  type AgentLoop,
} from '@zuno/agent-loop';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno/auth';
import { createBuiltinMemory } from '@zuno/memory';
import { createDockerSandbox } from '@zuno/sandbox-local-docker';
import { createFsSkillRepository } from '@zuno/skills';
import { createPostgresStorage } from '@zuno/storage';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { Storage } from '@zuno/storage/interface';
import type { LanguageModelV1 } from 'ai';
import type { Env } from './env.js';

export interface AuthConfig {
  readonly devBypass: boolean;
  readonly internalToken: string;
  readonly betterAuth: BetterAuthInstance;
}

export interface Composed {
  readonly agentLoop: AgentLoop;
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly authConfig: AuthConfig;
  readonly betterAuth: BetterAuthInstance;
}

export function compose(env: Env): Composed {
  const storage = createPostgresStorage({ connectionString: env.DATABASE_URL });
  const sandbox = createDockerSandbox({ baseImage: env.SANDBOX_BASE_IMAGE });
  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: 'skills',
    userSkillsRoot: 'user-skills',
    repoSkillsRoot: '.zuno/skills',
  });
  const model = composeModel(env);
  const agentLoop = createAgentLoop({ storage, sandbox, memory, skills, model });
  const betterAuth = createBetterAuthInstance({
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.BETTER_AUTH_URL,
    databaseUrl: env.DATABASE_URL,
  });
  const authConfig: AuthConfig = {
    devBypass: env.ZUNO_DEV_AUTH_BYPASS === 'true',
    internalToken: env.CRON_INTERNAL_TOKEN,
    betterAuth,
  };
  return { agentLoop, storage, sandbox, authConfig, betterAuth };
}

function composeModel(env: Env): LanguageModelV1 {
  switch (env.MODEL_PROVIDER) {
    case 'anthropic':
      return createAnthropicModel({
        modelId: env.MODEL_ID,
        apiKey: requireApiKey(env, 'anthropic'),
      });
    case 'anthropic-vertex':
      return createAnthropicVertexModel({
        modelId: env.MODEL_ID,
        project: requireGcp(env, 'GCP_PROJECT'),
        location: requireGcp(env, 'GCP_LOCATION'),
        ...(env.GCP_SERVICE_ACCOUNT_KEY !== undefined
          ? { serviceAccountKey: env.GCP_SERVICE_ACCOUNT_KEY }
          : {}),
      });
    case 'gemini-vertex':
      return createGeminiVertexModel({
        modelId: env.MODEL_ID,
        project: requireGcp(env, 'GCP_PROJECT'),
        location: requireGcp(env, 'GCP_LOCATION'),
        ...(env.GCP_SERVICE_ACCOUNT_KEY !== undefined
          ? { serviceAccountKey: env.GCP_SERVICE_ACCOUNT_KEY }
          : {}),
      });
    case 'openai':
      return createOpenAIModel({
        modelId: env.MODEL_ID,
        apiKey: requireApiKey(env, 'openai'),
        ...(env.OPENAI_BASE_URL !== undefined ? { baseUrl: env.OPENAI_BASE_URL } : {}),
        ...(env.OPENAI_ORG_ID !== undefined ? { organization: env.OPENAI_ORG_ID } : {}),
      });
  }
}

function requireApiKey(env: Env, providerName: string): string {
  if (env.MODEL_API_KEY === undefined) {
    throw new Error(`MODEL_API_KEY is required for MODEL_PROVIDER='${providerName}'`);
  }
  return env.MODEL_API_KEY;
}

function requireGcp(env: Env, key: 'GCP_PROJECT' | 'GCP_LOCATION'): string {
  const value = env[key];
  if (value === undefined) {
    throw new Error(`${key} is required for vertex MODEL_PROVIDER`);
  }
  return value;
}
