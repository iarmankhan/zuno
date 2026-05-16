import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orgId, sessionId as brandSessionId, userId } from '@zuno-ai/shared';
import type { Storage } from '../interface/index.js';
import type { ConformanceFactory } from './index.js';

const ORG = orgId('00000000-0000-7000-8000-000000000401');
const USER = userId('00000000-0000-7000-8000-000000000402');

export function runChatThreadsConformance(factory: ConformanceFactory): void {
  describe('Storage conformance: chat_thread_session_map', () => {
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

    it('1. mapThread + getSessionForThread roundtrip', async () => {
      const sid = await fixtureSession();
      const m = await storage.mapThread({
        platform: 'slack',
        threadId: 'C0123:1700000000.000100',
        sessionId: sid,
      });
      expect(m.isOk()).toBe(true);

      const r = await storage.getSessionForThread('slack', 'C0123:1700000000.000100');
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value).toBe(sid);
    });

    it('2. getSessionForThread on unknown thread returns not_found', async () => {
      const r = await storage.getSessionForThread('slack', 'C0123:never-mapped');
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('not_found');
    });

    it('3. mapThread is idempotent on (platform, threadId): re-mapping overwrites the session', async () => {
      const sidA = await fixtureSession();
      const sidB = await fixtureSession();
      await storage.mapThread({ platform: 'slack', threadId: 'reuse-thread', sessionId: sidA });
      const second = await storage.mapThread({
        platform: 'slack',
        threadId: 'reuse-thread',
        sessionId: sidB,
      });
      expect(second.isOk()).toBe(true);

      const r = await storage.getSessionForThread('slack', 'reuse-thread');
      if (r.isOk()) expect(r.value).toBe(sidB);
    });

    it('4. (platform, threadId) tuples are independent across platforms', async () => {
      const sidSlack = await fixtureSession();
      const sidTeams = await fixtureSession();
      await storage.mapThread({ platform: 'slack', threadId: 'shared-id', sessionId: sidSlack });
      await storage.mapThread({ platform: 'teams', threadId: 'shared-id', sessionId: sidTeams });

      const slack = await storage.getSessionForThread('slack', 'shared-id');
      const teams = await storage.getSessionForThread('teams', 'shared-id');
      if (slack.isOk()) expect(slack.value).toBe(sidSlack);
      if (teams.isOk()) expect(teams.value).toBe(sidTeams);
    });

    // FK-to-agent_sessions is enforced by Postgres only; the in-memory
    // backend has no FK machinery (dev/hello-world use case).
    it.skipIf(factory.backend === 'memory')('5. map for an unknown sessionId fails (FK to agent_sessions)', async () => {
      const fakeSid = brandSessionId('00000000-0000-7000-8000-0000000000ee');
      const r = await storage.mapThread({
        platform: 'slack',
        threadId: 'orphan-thread',
        sessionId: fakeSid,
      });
      expect(r.isErr()).toBe(true);
    });
  });
}
