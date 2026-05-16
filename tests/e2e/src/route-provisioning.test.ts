import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyMigrations, createPostgresStorage } from '@zuno-ai/storage';
import type { Storage } from '@zuno-ai/storage/interface';
import { buildRoutes } from '@zuno-ai/api-gateway/routes';
import { sessionId as brandSessionId } from '@zuno-ai/shared';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno-ai/auth';
import { createStubSandbox } from './stub-sandbox.js';

let betterAuth: BetterAuthInstance;

interface CreateRunResponse {
  readonly sessionId: string;
  readonly runUrl: string;
  readonly eventsUrl: string;
}

interface ErrorResponse {
  readonly error: string;
  readonly reason: string;
}

function readCreateRun(body: unknown): CreateRunResponse {
  if (body === null || typeof body !== 'object') throw new Error('not an object');
  const sessionId = readField(body, 'sessionId');
  const runUrl = readField(body, 'runUrl');
  const eventsUrl = readField(body, 'eventsUrl');
  if (typeof sessionId !== 'string' || typeof runUrl !== 'string' || typeof eventsUrl !== 'string') {
    throw new Error('createRun response missing fields');
  }
  return { sessionId, runUrl, eventsUrl };
}

function readError(body: unknown): ErrorResponse {
  if (body === null || typeof body !== 'object') throw new Error('not an object');
  const error = readField(body, 'error');
  const reason = readField(body, 'reason');
  if (typeof error !== 'string' || typeof reason !== 'string') {
    throw new Error('error response missing fields');
  }
  return { error, reason };
}

function readField(o: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(o, key) ? Reflect.get(o, key) : undefined;
}

describe('POST /agent/runs — workspace provisioning (#22)', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';
  let storage: Storage;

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
    const pool = new Pool({ connectionString: (() => { const u = new URL(connectionString); u.searchParams.set('options', '-c search_path="zuno",public'); return u.toString(); })() });
    try {
      await pool.query(
        'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts CASCADE',
      );
    } finally {
      await pool.end();
    }
    storage = createPostgresStorage({ connectionString });
  });

  afterEach(async () => {
    await storage.close();
  });

  it('creates session in workspace_state="none" with NO working copy (lazy provision lands at first tool call)', async () => {
    // Lazy provisioning (#50): POST /agent/runs no longer touches the
    // sandbox — pure-LLM turns ("hello") never pay sandbox cost. The
    // first sandbox-touching tool call (bash/read/write/edit/glob/fetch)
    // is what triggers ensureWorkspaceReady on the agent-loop side.
    // The route's only job here is the session row + the prompt
    // message; the sandbox stays untouched.
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });

    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'unused-in-test', betterAuth },
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'do the thing' }),
      }),
    );
    expect(res.status).toBe(200);
    const body = readCreateRun(await res.json());
    expect(typeof body.sessionId).toBe('string');

    const sess = await storage.getSession(brandSessionId(body.sessionId));
    expect(sess.isOk()).toBe(true);
    if (sess.isOk()) {
      expect(sess.value.workspaceState).toBe('none');
      expect(sess.value.workingCopyId).toBeNull();
      expect(sess.value.state.kind).toBe('running');
    }
  });

  it('service-account caller (api-key path) can create runs (#32 gating dropped)', async () => {
    // POST /agent/runs used to 403 service-account actors. The chat-bot
    // (#32) authenticates as a service account into the gateway, so
    // that gate had to come off. Identity-derived actor + orgId
    // protect against a service account impersonating a user: the
    // session lands with `actor: { kind: 'service_account', ... }` and
    // orgId comes from the bearer.
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const internalToken = 'svc-test-token';
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: false, internalToken, betterAuth },
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: {
          'x-zuno-internal-token': internalToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ prompt: 'service-account run' }),
      }),
    );
    expect(res.status).toBe(200);
    const body = readCreateRun(await res.json());
    const sess = await storage.getSession(brandSessionId(body.sessionId));
    expect(sess.isOk()).toBe(true);
    if (sess.isOk()) {
      expect(sess.value.actor.kind).toBe('service_account');
    }
  });

  it('rejects unknown fields like the legacy repoUrl with 400 (strict zod)', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });
    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'fix it', repoUrl: 'https://github.com/foo/bar' }),
      }),
    );
    expect(res.status).toBe(400);
    const body = readError(await res.json());
    expect(body.error).toBe('invalid_input');
  });

  it('rejects empty prompt with 400', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });
    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: '' }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
