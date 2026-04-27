import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { ok, type Result } from 'neverthrow';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { applyMigrations, createPostgresStorage } from '@zuno/storage';
import type { Storage } from '@zuno/storage/interface';
import { buildRoutes } from '@zuno/api-gateway/routes';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno/auth';
import {
  workingCopyId as brandWorkingCopyId,
  snapshotId as brandSnapshotId,
  workspaceId as brandWorkspaceId,
} from '@zuno/shared';
import type {
  Sandbox,
  SandboxError,
  CreateWorkingCopyInput,
  ProvisionWorkspaceInput,
  ProvisionedWorkspace,
  ProvisionedWorkingCopy,
} from '@zuno/sandbox/interface';
import { createStubSandbox } from './stub-sandbox.js';

const TEST_ENCRYPTION_KEY = 'cc'.repeat(32);

interface CapturedEnv {
  env: Record<string, string> | null;
}

/**
 * Wraps the e2e stub sandbox but captures the `env` passed to
 * `createWorkingCopy` so the test can assert exactly what reached the
 * sandbox layer.
 */
function createSpyingSandbox(workspaceRoot: string, captured: CapturedEnv): Sandbox {
  const inner = createStubSandbox({ workspaceRoot });
  return {
    ...inner,
    provisionWorkspace: async (
      input: ProvisionWorkspaceInput,
    ): Promise<Result<ProvisionedWorkspace, SandboxError>> => inner.provisionWorkspace(input),
    createWorkingCopy: async (
      input: CreateWorkingCopyInput,
    ): Promise<Result<ProvisionedWorkingCopy, SandboxError>> => {
      captured.env = { ...(input.env ?? {}) };
      return ok({
        workingCopyId: brandWorkingCopyId('00000000-0000-7000-8000-000000000020'),
        sandboxRef: workspaceRoot,
      });
    },
  };
}

void brandWorkspaceId;
void brandSnapshotId;

describe('SANDBOX_ENV_PASSTHROUGH is a strict allowlist (#47)', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';
  let storage: Storage;
  let betterAuth: BetterAuthInstance;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    connectionString = container.getConnectionUri();
    await applyMigrations({ connectionString });
    betterAuth = createBetterAuthInstance({
      secret: 'test-secret-must-be-at-least-32-chars-long',
      baseURL: 'http://test',
      databaseUrl: connectionString,
    });
  }, 120_000);

  afterAll(async () => {
    await betterAuth.close();
    if (container !== undefined) await container.stop();
  });

  beforeEach(async () => {
    const pool = new Pool({ connectionString });
    try {
      await pool.query(
        'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts, org_secrets CASCADE',
      );
    } finally {
      await pool.end();
    }
    storage = createPostgresStorage({
      connectionString,
      secretEncryptionKey: TEST_ENCRYPTION_KEY,
    });
  });

  afterEach(async () => {
    await storage.close();
  });

  it('forwards listed host vars + org secrets, blocks DATABASE_URL / BETTER_AUTH_SECRET / MODEL_API_KEY', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-secret-'));
    const captured: CapturedEnv = { env: null };
    const sandbox = createSpyingSandbox(workspaceRoot, captured);

    // Seed an org secret via the admin endpoint (proves the full HTTP path).
    const setSecret = await buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    }).fetch(
      new Request('http://test/api/secrets', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'GH_TOKEN', value: 'ghp_secret_value' }),
      }),
    );
    expect(setSecret.status).toBe(200);

    const hostEnv: Record<string, string> = {
      // Listed in passthrough — should reach the sandbox.
      HTTP_PROXY: 'http://corp-proxy:8080',
      // Listed but absent from host — should not appear in the env map.
      // (NO_PROXY intentionally not set.)
      // NOT listed in passthrough — gateway secrets that MUST NOT leak.
      DATABASE_URL: 'postgres://gateway-credentials',
      BETTER_AUTH_SECRET: 'super-secret-auth-key',
      MODEL_API_KEY: 'sk-very-secret-model-key',
      // Not listed and not a known gateway secret — must also be excluded.
      RANDOM_HOST_VAR: 'should-never-appear',
    };

    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: ['HTTP_PROXY', 'NO_PROXY'] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
      hostEnv,
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      }),
    );
    expect(res.status).toBe(200);

    const env = captured.env;
    expect(env).not.toBeNull();
    if (env === null) return;

    // Positive assertions.
    expect(env['HTTP_PROXY']).toBe('http://corp-proxy:8080');
    expect(env['GH_TOKEN']).toBe('ghp_secret_value');

    // Negative assertions — the strict allowlist contract.
    expect(env['DATABASE_URL']).toBeUndefined();
    expect(env['BETTER_AUTH_SECRET']).toBeUndefined();
    expect(env['MODEL_API_KEY']).toBeUndefined();
    expect(env['RANDOM_HOST_VAR']).toBeUndefined();
    // Listed but absent — shouldn't be present as undefined string.
    expect(env['NO_PROXY']).toBeUndefined();
  });

  it('org secrets win on collision with passthrough', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-secret-'));
    const captured: CapturedEnv = { env: null };
    const sandbox = createSpyingSandbox(workspaceRoot, captured);

    await buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    }).fetch(
      new Request('http://test/api/secrets', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'HTTP_PROXY', value: 'http://db-wins:9999' }),
      }),
    );

    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: ['HTTP_PROXY'] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
      hostEnv: { HTTP_PROXY: 'http://host-loses:8080' },
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      }),
    );
    expect(res.status).toBe(200);
    expect(captured.env?.['HTTP_PROXY']).toBe('http://db-wins:9999');
  });

  it('removed org secrets stop reaching the sandbox', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-secret-'));
    const captured: CapturedEnv = { env: null };
    const sandbox = createSpyingSandbox(workspaceRoot, captured);

    const adminApp = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });

    await adminApp.fetch(
      new Request('http://test/api/secrets', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'OLD_TOKEN', value: 'old' }),
      }),
    );
    const removed = await adminApp.fetch(
      new Request('http://test/api/secrets', {
        method: 'DELETE',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'OLD_TOKEN' }),
      }),
    );
    expect(removed.status).toBe(200);

    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
      hostEnv: {},
    });
    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'hi' }),
      }),
    );
    expect(res.status).toBe(200);
    expect(captured.env?.['OLD_TOKEN']).toBeUndefined();
  });
});
