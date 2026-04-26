import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { mkdtemp, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyMigrations, createPostgresStorage } from '@zuno/storage';
import type { Storage } from '@zuno/storage/interface';
import { buildRoutes } from '@zuno/api-gateway/routes';
import { sessionId as brandSessionId } from '@zuno/shared';
import { createBetterAuthInstance, type BetterAuthInstance } from '@zuno/auth';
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

const FIXTURE_REPO = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'sample-repo',
);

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
    const pool = new Pool({ connectionString });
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

  it('creates session, workspace, working copy + links them via setSessionWorkspace', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    await cp(FIXTURE_REPO, workspaceRoot, { recursive: true });
    const sandbox = createStubSandbox({ workspaceRoot });

    const app = buildRoutes({
      storage,
      sandbox,
      authCfg: { devBypass: true, internalToken: 'unused-in-test', betterAuth },
    });

    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({
          prompt: 'fix the failing test',
          repoUrl: 'https://github.com/zuno-test/sample-repo',
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body = readCreateRun(await res.json());
    expect(typeof body.sessionId).toBe('string');

    const sess = await storage.getSession(brandSessionId(body.sessionId));
    expect(sess.isOk()).toBe(true);
    if (sess.isOk()) {
      expect(sess.value.workspaceId).not.toBeNull();
      expect(sess.value.workingCopyId).not.toBeNull();
      expect(sess.value.state.kind).toBe('running');
    }
  });

  it('rejects malformed repoUrl with 400', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });
    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'fix it', repoUrl: 'not-a-real-url://nope' }),
      }),
    );
    expect(res.status).toBe(400);
    const body = readError(await res.json());
    expect(body.error).toBe('invalid_input');
    expect(body.reason).toContain('repoUrl');
  });

  it('rejects missing repoUrl with 400', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-route-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });
    const res = await app.fetch(
      new Request('http://test/agent/runs', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ prompt: 'fix it' }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
