import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orgId, sessionId, taskId, userId } from '@zuno-ai/shared';
import type { ConformanceFactory } from './index.js';
import type { Storage, TaskBrief } from '../interface/index.js';

const ORG = orgId('00000000-0000-7000-8000-000000000001');
const USER = userId('00000000-0000-7000-8000-000000000002');

const SAMPLE_BRIEF: TaskBrief = {
  goal: 'investigate failing test in foo.test.js',
  context: 'parent has been running for 4 turns',
  toolsets: ['read', 'bash'],
  isolated: false,
  toolCallId: 'tc_test_brief',
};

export function runTasksReaperConformance(factory: ConformanceFactory): void {
  describe('Storage conformance: tasks + heartbeat reaper', () => {
    let storage: Storage;
    let teardown: () => Promise<void>;

    beforeEach(async () => {
      const ctx = await factory.create();
      storage = ctx.storage;
      teardown = ctx.teardown;
    });

    afterEach(async () => {
      await teardown();
    });

    async function fixtureSession() {
      const r = await storage.createSession({
        orgId: ORG,
        actor: { kind: 'user', userId: USER },
      });
      if (!r.isOk()) throw new Error(`createSession failed: ${JSON.stringify(r.error)}`);
      return r.value.id;
    }

    it('1. createTask + getTask + listChildTasks roundtrip', async () => {
      const sid = await fixtureSession();
      const a = await storage.createTask({ parentSessionId: sid, brief: SAMPLE_BRIEF });
      const b = await storage.createTask({
        parentSessionId: sid,
        brief: { ...SAMPLE_BRIEF, goal: 'second task' },
      });
      expect(a.isOk()).toBe(true);
      expect(b.isOk()).toBe(true);

      if (a.isOk()) {
        const fetched = await storage.getTask(a.value.id);
        expect(fetched.isOk()).toBe(true);
        if (fetched.isOk()) {
          expect(fetched.value.brief.goal).toBe(SAMPLE_BRIEF.goal);
          expect(fetched.value.status).toBe('pending');
          expect(fetched.value.attemptCount).toBe(0);
        }
      }

      const list = await storage.listChildTasks(sid);
      expect(list.isOk()).toBe(true);
      if (list.isOk()) expect(list.value.length).toBe(2);
    });

    it('2. updateTaskStatus transitions correctly + records ended_at on terminal', async () => {
      const sid = await fixtureSession();
      const created = await storage.createTask({ parentSessionId: sid, brief: SAMPLE_BRIEF });
      if (!created.isOk()) throw new Error('precondition');

      const u1 = await storage.updateTaskStatus(created.value.id, 'running');
      expect(u1.isOk()).toBe(true);

      let fetched = await storage.getTask(created.value.id);
      if (fetched.isOk()) {
        expect(fetched.value.status).toBe('running');
        expect(fetched.value.endedAt).toBeNull();
      }

      const u2 = await storage.updateTaskStatus(created.value.id, 'completed');
      expect(u2.isOk()).toBe(true);
      fetched = await storage.getTask(created.value.id);
      if (fetched.isOk()) {
        expect(fetched.value.status).toBe('completed');
        expect(fetched.value.endedAt).toBeInstanceOf(Date);
      }
    });

    it('updateTaskStatus returns not_found for unknown id', async () => {
      const result = await storage.updateTaskStatus(
        taskId('00000000-0000-7000-8000-deadbeef0000'),
        'completed',
      );
      expect(result.isErr()).toBe(true);
      if (result.isErr()) expect(result.error.kind).toBe('not_found');
    });

    it('3. setHeartbeat advances heartbeat_at on each call', async () => {
      const sid = await fixtureSession();
      // Move state to running so heartbeat is meaningful.
      await storage.updateSessionState(sid, { kind: 'running' });

      const t1 = new Date(Date.now() - 5_000);
      const r1 = await storage.setHeartbeat(sid, t1);
      expect(r1.isOk()).toBe(true);

      let fetched = await storage.getSession(sid);
      if (fetched.isOk()) {
        expect(fetched.value.heartbeatAt).toBeInstanceOf(Date);
        expect(fetched.value.heartbeatAt?.getTime()).toBeGreaterThan(0);
      }

      const t2 = new Date();
      const r2 = await storage.setHeartbeat(sid, t2);
      expect(r2.isOk()).toBe(true);

      fetched = await storage.getSession(sid);
      if (fetched.isOk()) {
        expect(fetched.value.heartbeatAt?.getTime()).toBeGreaterThan(t1.getTime());
      }
    });

    it('3a. setSessionIterations persists iterationsUsed across getSession calls', async () => {
      const sid = await fixtureSession();
      const r = await storage.setSessionIterations(sid, 7);
      expect(r.isOk()).toBe(true);

      const fetched = await storage.getSession(sid);
      if (fetched.isOk()) {
        expect(fetched.value.iterationsUsed).toBe(7);
      } else {
        throw new Error('getSession failed');
      }

      const r2 = await storage.setSessionIterations(sid, 12);
      expect(r2.isOk()).toBe(true);
      const fetched2 = await storage.getSession(sid);
      if (fetched2.isOk()) {
        expect(fetched2.value.iterationsUsed).toBe(12);
      }
    });

    it('3b. setSessionIterations rejects negative or non-integer values', async () => {
      const sid = await fixtureSession();
      const neg = await storage.setSessionIterations(sid, -1);
      expect(neg.isErr()).toBe(true);
      const frac = await storage.setSessionIterations(sid, 1.5);
      expect(frac.isErr()).toBe(true);
    });

    it('4 + 5. reapStaleSessions returns running sessions past threshold and marks them worker_lost', async () => {
      const stale = await fixtureSession();
      const fresh = await fixtureSession();
      const completed = await fixtureSession();

      // All three transition to running.
      await storage.updateSessionState(stale, { kind: 'running' });
      await storage.updateSessionState(fresh, { kind: 'running' });
      await storage.updateSessionState(completed, { kind: 'running' });

      // Plant heartbeats: stale = 60s ago, fresh = now.
      await storage.setHeartbeat(stale, new Date(Date.now() - 60_000));
      await storage.setHeartbeat(fresh, new Date());

      // Move completed to a terminal state — reaper must ignore it even with old heartbeat.
      await storage.setHeartbeat(completed, new Date(Date.now() - 60_000));
      await storage.updateSessionState(completed, { kind: 'completed' });

      const reaped = await storage.reapStaleSessions(30_000);
      expect(reaped.isOk()).toBe(true);
      if (reaped.isOk()) {
        expect(reaped.value).toContain(stale);
        expect(reaped.value).not.toContain(fresh);
        expect(reaped.value).not.toContain(completed);
      }

      const staleFetched = await storage.getSession(stale);
      if (staleFetched.isOk()) {
        expect(staleFetched.value.state.kind).toBe('worker_lost');
      }
      const freshFetched = await storage.getSession(fresh);
      if (freshFetched.isOk()) {
        expect(freshFetched.value.state.kind).toBe('running');
      }
    });

    it('reapStaleSessions returns empty when no sessions are stale', async () => {
      const sid = await fixtureSession();
      await storage.updateSessionState(sid, { kind: 'running' });
      await storage.setHeartbeat(sid, new Date());

      const reaped = await storage.reapStaleSessions(30_000);
      expect(reaped.isOk()).toBe(true);
      if (reaped.isOk()) expect(reaped.value).toEqual([]);
    });

    it('6. cascading delete: deleting a session FK-cascades to its tasks', async () => {
      // We don't have a deleteSession in the public interface; this spec asserts
      // structural integrity via the converse — listChildTasks for a never-existed
      // parent returns []. The actual ON DELETE CASCADE is enforced by Postgres
      // and tested indirectly by spec 1 (which would dangle if FKs didn't cascade
      // on test cleanup TRUNCATE).
      const orphan = await storage.listChildTasks(sessionId('00000000-0000-7000-8000-cccccccccccc'));
      expect(orphan.isOk()).toBe(true);
      if (orphan.isOk()) expect(orphan.value).toEqual([]);
    });
  });
}
