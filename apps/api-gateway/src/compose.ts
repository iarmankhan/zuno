import { createAgentLoop, type AgentLoop } from '@zuno/agent-loop';
import {
  createAnthropicModel,
  createAnthropicVertexModel,
  createGeminiVertexModel,
  createOpenAIModel,
} from './model-factories.js';
import { createTokenAdapter } from './token-adapter-factory.js';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno/auth';
import { createBuiltinMemory } from '@zuno/memory';
import { createDockerSandbox } from '@zuno/sandbox-local-docker';
import { createDaytonaSandbox } from '@zuno/sandbox-daytona';
import { createFsSkillRepository } from '@zuno/skills';
import { createPostgresStorage } from '@zuno/storage';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { Storage } from '@zuno/storage/interface';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { Env } from './env.js';

export interface AuthConfig {
  readonly devBypass: boolean;
  readonly internalToken: string;
  readonly betterAuth: BetterAuthInstance;
}

export interface SandboxEnvPolicy {
  /** Strict allowlist of host env-var names that may pass through. */
  readonly passthroughNames: readonly string[];
}

export interface Composed {
  readonly agentLoop: AgentLoop;
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly sandboxEnvPolicy: SandboxEnvPolicy;
  readonly authConfig: AuthConfig;
  readonly betterAuth: BetterAuthInstance;
}

export function compose(env: Env): Composed {
  const storage = createPostgresStorage({
    connectionString: env.DATABASE_URL,
    ...(env.ZUNO_SECRET_ENCRYPTION_KEY !== undefined
      ? { secretEncryptionKey: env.ZUNO_SECRET_ENCRYPTION_KEY }
      : {}),
  });
  const sandbox = composeSandbox(env);
  const sandboxEnvPolicy: SandboxEnvPolicy = {
    passthroughNames: parsePassthrough(env.SANDBOX_ENV_PASSTHROUGH),
  };
  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: 'skills',
    userSkillsRoot: 'user-skills',
    repoSkillsRoot: '.zuno/skills',
  });
  const model = composeModel(env);
  const tokenAdapter = createTokenAdapter(env.MODEL_PROVIDER, env.MODEL_ID);
  // Lazy provisioning (#50) lives in the loop now — wire the same
  // sandbox env policy through so org_secrets + the strict allowlist
  // both reach the new working copy whenever it's created on demand.
  const agentLoop = createAgentLoop({
    storage,
    sandbox,
    memory,
    skills,
    model,
    tokenAdapter,
    sandboxEnvPolicy,
  });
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
  return { agentLoop, storage, sandbox, sandboxEnvPolicy, authConfig, betterAuth };
}

function parsePassthrough(raw: string): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[,\s]+/)) {
    const trimmed = part.trim();
    if (trimmed === '') continue;
    if (!/^[A-Z][A-Z0-9_]{0,127}$/.test(trimmed)) {
      throw new Error(
        `SANDBOX_ENV_PASSTHROUGH entry "${trimmed}" must be POSIX env-var-shaped (uppercase, leading letter, ≤128 chars)`,
      );
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function composeSandbox(env: Env): Sandbox {
  switch (env.SANDBOX_KIND) {
    case 'local-docker':
      return createDockerSandbox({ baseImage: env.SANDBOX_BASE_IMAGE });
    case 'daytona': {
      if (env.DAYTONA_API_KEY === undefined) {
        throw new Error("DAYTONA_API_KEY is required when SANDBOX_KIND='daytona'");
      }
      return createDaytonaSandbox({
        apiKey: env.DAYTONA_API_KEY,
        ...(env.DAYTONA_API_URL !== undefined ? { apiUrl: env.DAYTONA_API_URL } : {}),
        defaultImage: env.SANDBOX_BASE_IMAGE,
        ...(env.DAYTONA_NETWORK_ALLOWLIST !== undefined
          ? { networkAllowList: env.DAYTONA_NETWORK_ALLOWLIST }
          : {}),
      });
    }
  }
}

function composeModel(env: Env): LanguageModelV3 {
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
