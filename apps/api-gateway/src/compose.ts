import { createAgentLoop, type AgentLoop } from '@zuno-ai/agent-loop';
import {
  createAnthropicModel,
  createAnthropicVertexModel,
  createGeminiVertexModel,
  createOpenAIModel,
} from './model-factories.js';
import { createTokenAdapter } from './token-adapter-factory.js';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno-ai/auth';
import { createBuiltinMemory } from '@zuno-ai/memory';
import { createDirectSystemSandbox } from '@zuno-ai/sandbox-direct-system';
import { createDockerSandbox } from '@zuno-ai/sandbox-local-docker';
import { createDaytonaSandbox } from '@zuno-ai/sandbox-daytona';
import { createFsSkillRepository } from '@zuno-ai/skills';
import { createPostgresStorage } from '@zuno-ai/storage';
import type { Sandbox } from '@zuno-ai/sandbox/interface';
import type { Storage } from '@zuno-ai/storage/interface';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { Env } from './env.js';
import {
  optionalNonEmpty,
  resolveVertexLocation,
  resolveVertexProject,
  resolveVertexServiceAccountKey,
} from './env.js';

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
    executionSandbox: sandbox,
    workspaceController: sandbox,
    sandboxKind: env.SANDBOX_KIND,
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
    case 'direct-system':
      return createDirectSystemSandbox({
        ...(env.DIRECT_SYSTEM_ROOT !== undefined ? { rootDir: env.DIRECT_SYSTEM_ROOT } : {}),
      });
    case 'local-docker':
      return createDockerSandbox({ baseImage: env.SANDBOX_BASE_IMAGE });
    case 'daytona': {
      if (env.DAYTONA_API_KEY === undefined) {
        throw new Error("DAYTONA_API_KEY is required when SANDBOX_KIND='daytona'");
      }
      const networkAllowList = optionalNonEmpty(env.DAYTONA_NETWORK_ALLOWLIST);
      return createDaytonaSandbox({
        apiKey: env.DAYTONA_API_KEY,
        ...(env.DAYTONA_API_URL !== undefined ? { apiUrl: env.DAYTONA_API_URL } : {}),
        defaultImage: env.SANDBOX_BASE_IMAGE,
        autoStopIntervalMinutes: env.DAYTONA_AUTO_STOP_INTERVAL_MINUTES,
        ...(env.DAYTONA_AUTO_DELETE_INTERVAL_MINUTES !== undefined
          ? { autoDeleteIntervalMinutes: env.DAYTONA_AUTO_DELETE_INTERVAL_MINUTES }
          : {}),
        ...(networkAllowList !== undefined ? { networkAllowList } : {}),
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
      {
        const serviceAccountKey = resolveVertexServiceAccountKey(env);
        return createAnthropicVertexModel({
          modelId: env.MODEL_ID,
          project: requireVertexProject(env),
          location: requireVertexLocation(env),
          ...(serviceAccountKey !== undefined ? { serviceAccountKey } : {}),
        });
      }
    case 'gemini-vertex':
      {
        const serviceAccountKey = resolveVertexServiceAccountKey(env);
        return createGeminiVertexModel({
          modelId: env.MODEL_ID,
          project: requireVertexProject(env),
          location: requireVertexLocation(env),
          ...(serviceAccountKey !== undefined ? { serviceAccountKey } : {}),
        });
      }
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

function requireVertexProject(env: Env): string {
  const value = resolveVertexProject(env);
  if (value === undefined) {
    throw new Error('GCP_PROJECT or VERTEX_AI_PROJECT_ID is required for vertex MODEL_PROVIDER');
  }
  return value;
}

function requireVertexLocation(env: Env): string {
  const value = resolveVertexLocation(env);
  if (value === undefined) {
    throw new Error('GCP_LOCATION or VERTEX_AI_LOCATION is required for vertex MODEL_PROVIDER');
  }
  return value;
}
