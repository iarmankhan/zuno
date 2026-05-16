import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentLoop } from '@zuno-ai/agent-loop';
import { createBuiltinMemory } from '@zuno-ai/memory';
import { createFsSkillRepository } from '@zuno-ai/skills';
import { createPostgresStorage, applyMigrations } from '@zuno-ai/storage';
import type { Storage } from '@zuno-ai/storage/interface';
import { orgId, userId } from '@zuno-ai/shared';
import { createStubSandbox } from './stub-sandbox.js';
import { createScriptedModel } from './scripted-model.js';

describe('M1 DoD smoke', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let connectionString = '';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    connectionString = container.getConnectionUri();
    await applyMigrations({ connectionString });
  }, 120_000);

  afterAll(async () => {
    if (container !== undefined) await container.stop();
  });

  async function freshStorage(): Promise<Storage> {
    const truncatePool = new Pool({ connectionString: (() => { const u = new URL(connectionString); u.searchParams.set('options', '-c search_path="zuno",public'); return u.toString(); })() });
    try {
      await truncatePool.query(
        'TRUNCATE agent_sessions, messages, tasks, events, workspaces, working_copies, user_memory_entries, org_memory_entries, org_memory_drafts CASCADE',
      );
    } finally {
      await truncatePool.end();
    }
    return createPostgresStorage({ connectionString });
  }

  async function emptyWorkspace(): Promise<string> {
    // The harness no longer seeds files. The scripted model populates
    // /workspace via inline bash before reading or editing. This proves the
    // empty-workspace flow that #22's walk-back established.
    return await mkdtemp(join(tmpdir(), 'zuno-e2e-'));
  }

  it('happy path: agent reads test, edits foo.js, re-runs test, marks session completed', async () => {
    const storage = await freshStorage();
    const workspaceRoot = await emptyWorkspace();
    const sandbox = createStubSandbox({ workspaceRoot });

    // Workspace starts empty (per the M2 walk-back). Agent's first turns
    // populate it via bash; subsequent turns read/edit/run as before.
    // Stand-ins for the original sample-repo fixture content; the same
    // bug-and-fix logic the M1 demo proved.
    const seedFooJs =
      "// Deliberately wrong: returns a + b - 1 instead of a + b.\n" +
      'export function add(a, b) {\n' +
      '  return a + b - 1;\n' +
      '}\n';
    const seedFooTestJs =
      "import { test } from 'node:test';\n" +
      "import { strict as assert } from 'node:assert';\n" +
      "import { add } from './foo.js';\n\n" +
      "test('add(2, 3) === 5', () => {\n" +
      '  assert.equal(add(2, 3), 5);\n' +
      '});\n';
    const seedPackageJson = '{"name":"sample-repo","private":true,"type":"module"}\n';

    const { model } = createScriptedModel([
      {
        text: 'Workspace is empty. Seeding the project files inline.',
        toolCall: {
          toolCallId: 'tc_seed',
          toolName: 'bash',
          args: {
            command:
              `cat > package.json <<'PKG'\n${seedPackageJson}PKG\n` +
              `cat > foo.js <<'JS'\n${seedFooJs}JS\n` +
              `cat > foo.test.js <<'TJS'\n${seedFooTestJs}TJS\n`,
          },
        },
      },
      {
        text: 'Reading the failing test to understand the bug.',
        toolCall: {
          toolCallId: 'tc_read_test',
          toolName: 'read',
          args: { path: 'foo.test.js' },
        },
      },
      {
        text: 'Now reading foo.js to find the bug.',
        toolCall: {
          toolCallId: 'tc_read_impl',
          toolName: 'read',
          args: { path: 'foo.js' },
        },
      },
      {
        text: 'The bug is `a + b - 1`. Fixing it to `a + b`.',
        toolCall: {
          toolCallId: 'tc_edit',
          toolName: 'edit',
          args: { path: 'foo.js', oldString: 'return a + b - 1;', newString: 'return a + b;' },
        },
      },
      {
        text: 'Re-running the test to confirm the fix.',
        toolCall: {
          toolCallId: 'tc_test',
          toolName: 'bash',
          args: { command: 'node --test foo.test.js' },
        },
      },
      {
        text: 'Test passes. Done.',
      },
    ]);

    const skills = createFsSkillRepository({
      orgSkillsRoot: '/tmp/zuno-no-skills-org',
      userSkillsRoot: '/tmp/zuno-no-skills-user',
      repoSkillsRoot: '.zuno/skills',
    });
    const memory = createBuiltinMemory(storage);
    const loop = createAgentLoop({ storage, sandbox, memory, skills, model });

    const created = await storage.createSession({
      orgId: orgId('00000000-0000-7000-8000-000000000002'),
      actor: { kind: 'user', userId: userId('00000000-0000-7000-8000-000000000001') },
      iterationBudget: 20,
    });
    if (!created.isOk()) throw new Error('createSession failed');
    await storage.appendMessage({
      sessionId: created.value.id,
      role: 'user',
      parts: [{ type: 'text', text: 'Fix the failing test in foo.test.js.' }],
    });
    await storage.updateSessionState(created.value.id, { kind: 'running' });

    let outcome: 'continue' | 'done' | 'failed' | 'waiting' | 'split' | undefined;
    for (let i = 0; i < 10; i++) {
      const r = await loop.runTurn({ sessionId: created.value.id });
      if (!r.isOk()) throw new Error(`runTurn err: ${JSON.stringify(r.error)}`);
      outcome = r.value.outcome.kind;
      if (outcome !== 'continue') break;
    }
    expect(outcome).toBe('done');

    const finalSess = await storage.getSession(created.value.id);
    if (!finalSess.isOk()) throw new Error('getSession failed');
    expect(finalSess.value.state.kind).toBe('completed');

    const foo = await readFile(join(workspaceRoot, 'foo.js'), 'utf8');
    expect(foo).toContain('return a + b;');
    expect(foo).not.toContain('return a + b - 1;');

    const events = await storage.getEvents(created.value.id);
    if (events.isOk()) {
      const kinds = events.value.map((e) => e.event.kind);
      expect(kinds).toContain('agent.run.completed');
      expect(kinds.filter((k) => k === 'agent.tool.called').length).toBeGreaterThanOrEqual(4);
    }

    await storage.close();
  });

  it('budget exhaustion: iterationBudget=0 → grace turn, then failed with budget_exhausted', async () => {
    const storage = await freshStorage();
    const workspaceRoot = await emptyWorkspace();
    const sandbox = createStubSandbox({ workspaceRoot });
    const { model } = createScriptedModel([{ text: 'Wrapping up.' }]);

    const skills = createFsSkillRepository({
      orgSkillsRoot: '/tmp/zuno-no-skills-org',
      userSkillsRoot: '/tmp/zuno-no-skills-user',
      repoSkillsRoot: '.zuno/skills',
    });
    const memory = createBuiltinMemory(storage);
    const loop = createAgentLoop({ storage, sandbox, memory, skills, model });

    const created = await storage.createSession({
      orgId: orgId('00000000-0000-7000-8000-000000000002'),
      actor: { kind: 'user', userId: userId('00000000-0000-7000-8000-000000000001') },
      iterationBudget: 0,
    });
    if (!created.isOk()) throw new Error('createSession failed');
    await storage.appendMessage({
      sessionId: created.value.id,
      role: 'user',
      parts: [{ type: 'text', text: 'Do something complex.' }],
    });
    await storage.updateSessionState(created.value.id, { kind: 'running' });

    const r = await loop.runTurn({ sessionId: created.value.id });
    if (!r.isOk()) throw new Error(`runTurn err: ${JSON.stringify(r.error)}`);
    expect(r.value.outcome.kind).toBe('failed');
    if (r.value.outcome.kind === 'failed') {
      expect(r.value.outcome.reason).toBe('budget_exhausted');
    }

    const finalSess = await storage.getSession(created.value.id);
    if (finalSess.isOk()) expect(finalSess.value.state.kind).toBe('failed');

    const events = await storage.getEvents(created.value.id);
    if (events.isOk()) {
      const failed = events.value.find((e) => e.event.kind === 'agent.run.failed');
      expect(failed).toBeDefined();
      if (failed?.event.kind === 'agent.run.failed') {
        expect(failed.event.payload.reason).toBe('budget_exhausted');
      }
    }

    await storage.close();
  });

  it('camp B recovery: worker_lost session resumes via re-running runTurn', async () => {
    const storage = await freshStorage();
    const workspaceRoot = await emptyWorkspace();
    const sandbox = createStubSandbox({ workspaceRoot });
    const { model } = createScriptedModel([{ text: 'Recovered and finished.' }]);

    const skills = createFsSkillRepository({
      orgSkillsRoot: '/tmp/zuno-no-skills-org',
      userSkillsRoot: '/tmp/zuno-no-skills-user',
      repoSkillsRoot: '.zuno/skills',
    });
    const memory = createBuiltinMemory(storage);
    const loop = createAgentLoop({ storage, sandbox, memory, skills, model });

    const created = await storage.createSession({
      orgId: orgId('00000000-0000-7000-8000-000000000002'),
      actor: { kind: 'user', userId: userId('00000000-0000-7000-8000-000000000001') },
      iterationBudget: 5,
    });
    if (!created.isOk()) throw new Error('createSession failed');
    await storage.appendMessage({
      sessionId: created.value.id,
      role: 'user',
      parts: [{ type: 'text', text: 'recover me' }],
    });
    await storage.updateSessionState(created.value.id, { kind: 'running' });

    // Simulate the worker dying mid-run: heartbeat is way old, reaper flips
    // the session to worker_lost.
    await storage.setHeartbeat(created.value.id, new Date(Date.now() - 120_000));
    const reaped = await storage.reapStaleSessions(60_000);
    if (!reaped.isOk()) throw new Error('reap failed');
    expect(reaped.value).toContain(created.value.id);

    // A fresh worker now picks the worker_lost session up and re-runs it.
    // The agent loop is supposed to flip worker_lost → running and finish.
    const r = await loop.runTurn({ sessionId: created.value.id });
    if (!r.isOk()) throw new Error(`runTurn err: ${JSON.stringify(r.error)}`);
    expect(r.value.outcome.kind).toBe('done');

    const finalSess = await storage.getSession(created.value.id);
    if (finalSess.isOk()) expect(finalSess.value.state.kind).toBe('completed');

    await storage.close();
  });
});
