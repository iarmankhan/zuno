import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { applyMigrations, createPostgresStorage } from '@zuno-ai/storage';
import type { Storage } from '@zuno-ai/storage/interface';
import { buildRoutes } from '@zuno-ai/api-gateway/routes';
import { createBetterAuthInstance, DEV_ORG_ID, DEV_USER_ID, type BetterAuthInstance } from '@zuno-ai/auth';
import { createBuiltinMemory } from '@zuno-ai/memory';
import { sessionId as brandSessionId } from '@zuno-ai/shared';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStubSandbox } from './stub-sandbox.js';

function readField(o: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(o, key) ? Reflect.get(o, key) : undefined;
}

function readEntries(body: unknown): readonly { content: string; source: string }[] {
  if (typeof body !== 'object' || body === null) return [];
  const raw: unknown = readField(body, 'entries');
  if (!Array.isArray(raw)) return [];
  const out: { content: string; source: string }[] = [];
  for (let i = 0; i < raw.length; i++) {
    const e: unknown = raw[i];
    if (typeof e !== 'object' || e === null) continue;
    const content = readField(e, 'content');
    const source = readField(e, 'source');
    if (typeof content === 'string' && typeof source === 'string') {
      out.push({ content, source });
    }
  }
  return out;
}

describe('POST/GET/DELETE /memory/org (#30 Layer 2a)', () => {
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
    const pool = new Pool({ connectionString: (() => { const u = new URL(connectionString); u.searchParams.set('options', '-c search_path="zuno",public'); return u.toString(); })() });
    try {
      await pool.query(
        'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts, org_secrets CASCADE',
      );
    } finally {
      await pool.end();
    }
    storage = createPostgresStorage({ connectionString });
  });

  afterEach(async () => {
    await storage.close();
  });

  it('admin POST adds an org-memory entry; GET lists it; the entry surfaces in MemoryProvider.buildSystemPromptBlock', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-mem-org-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'unused', betterAuth },
    });

    const post = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'Always use kebab-case for filenames.' }),
      }),
    );
    expect(post.status).toBe(200);

    const list = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'GET',
        headers: { authorization: 'Bearer dev-token' },
      }),
    );
    expect(list.status).toBe(200);
    const entries = readEntries(await list.json());
    expect(entries.length).toBe(1);
    expect(entries[0]?.content).toBe('Always use kebab-case for filenames.');
    expect(entries[0]?.source).toBe('admin');

    // Acceptance criterion: a session in the same org sees the entry in
    // its system-prompt block. devBypass resolves to DEV_USER_ID +
    // DEV_ORG_ID, so we render against those.
    const memory = createBuiltinMemory(storage);
    const block = await memory.buildSystemPromptBlock({
      orgId: DEV_ORG_ID,
      userId: DEV_USER_ID,
      sessionId: brandSessionId('00000000-0000-7000-8000-0000000000ff'),
    });
    expect(block.isOk()).toBe(true);
    if (block.isOk()) {
      expect(block.value).toContain('Always use kebab-case for filenames.');
      expect(block.value).toContain('## Org notes');
    }

    // Audit field: created_by_user_id MUST be the admin actor's userId.
    // The public MemoryEntry shape doesn't expose this column, so check
    // it directly via SQL (it's the acceptance criterion for #30).
    const auditPool = new Pool({ connectionString: (() => { const u = new URL(connectionString); u.searchParams.set('options', '-c search_path="zuno",public'); return u.toString(); })() });
    try {
      const audit = await auditPool.query<{ created_by_user_id: string | null }>(
        `SELECT created_by_user_id FROM org_memory_entries WHERE org_id = $1`,
        [DEV_ORG_ID],
      );
      expect(audit.rows.length).toBe(1);
      expect(audit.rows[0]?.created_by_user_id).toBe(DEV_USER_ID);
    } finally {
      await auditPool.end();
    }
  });

  it('DELETE removes an org-memory entry', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-mem-org-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'unused', betterAuth },
    });

    const post = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'doomed entry' }),
      }),
    );
    const created: unknown = await post.json();
    if (typeof created !== 'object' || created === null) throw new Error('not an object');
    const id = readField(created, 'id');
    expect(typeof id).toBe('string');
    if (typeof id !== 'string') return;

    const del = await app.fetch(
      new Request(`http://test/memory/org/${id}`, {
        method: 'DELETE',
        headers: { authorization: 'Bearer dev-token' },
      }),
    );
    expect(del.status).toBe(200);

    const list = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'GET',
        headers: { authorization: 'Bearer dev-token' },
      }),
    );
    expect(readEntries(await list.json())).toEqual([]);
  });

  it('non-admin actor (api-key path) gets 403', async () => {
    // Better Auth devBypass returns an org_admin user. Simulate a
    // non-admin by using the internal-token path which resolves to a
    // service_account identity — `requireOrgAdmin` rejects service
    // accounts. (Real api-key actors will exercise the same gate
    // when their role isn't org_admin.)
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-mem-org-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: false, internalToken: 'svc-token', betterAuth },
    });

    const res = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'POST',
        headers: { 'x-zuno-internal-token': 'svc-token', 'content-type': 'application/json' },
        body: JSON.stringify({ content: 'should not land' }),
      }),
    );
    expect(res.status).toBe(403);
  });

  it('rejects empty content with 400', async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'zuno-mem-org-'));
    const sandbox = createStubSandbox({ workspaceRoot });
    const app = buildRoutes({
      storage,
      sandbox,
      sandboxEnvPolicy: { passthroughNames: [] },
      authCfg: { devBypass: true, internalToken: 'x', betterAuth },
    });
    const res = await app.fetch(
      new Request('http://test/memory/org', {
        method: 'POST',
        headers: { authorization: 'Bearer dev-token', 'content-type': 'application/json' },
        body: JSON.stringify({ content: '' }),
      }),
    );
    expect(res.status).toBe(400);
  });
});
