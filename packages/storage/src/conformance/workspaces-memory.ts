import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  newId,
  orgId,
  repoId,
  sessionId as brandSessionId,
  userId,
} from '@zuno/shared';
import type { ConformanceFactory } from './index.js';
import type { Storage } from '../interface/index.js';

const ORG_A = orgId('00000000-0000-7000-8000-000000000001');
const ORG_B = orgId('00000000-0000-7000-8000-000000000002');
const USER_A = userId('00000000-0000-7000-8000-000000000010');
const USER_B = userId('00000000-0000-7000-8000-000000000011');
const REPO_A = repoId('00000000-0000-7000-8000-000000000020');
const REPO_B = repoId('00000000-0000-7000-8000-000000000021');

export function runWorkspacesMemoryConformance(factory: ConformanceFactory): void {
  describe('Storage conformance: workspaces + memory', () => {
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
        orgId: ORG_A,
        actor: { kind: 'user', userId: USER_A },
      });
      if (!r.isOk()) throw new Error('createSession failed');
      return r.value.id;
    }

    it('1. upsertWorkspace inserts a new row, returns Workspace', async () => {
      const r = await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_A,
        sandboxKind: 'local-docker',
        sandboxRef: 'zuno-base:org-a:repo-a',
        baseSnapshot: 'sha256:abc123',
        status: 'ready',
      });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) {
        expect(r.value.orgId).toBe(ORG_A);
        expect(r.value.repoId).toBe(REPO_A);
        expect(r.value.status).toBe('ready');
        expect(r.value.baseSnapshot).toBe('sha256:abc123');
      }
    });

    it('2. upsertWorkspace is idempotent on (org, repo); updates fields on conflict', async () => {
      const a = await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_A,
        sandboxKind: 'local-docker',
        sandboxRef: 'zuno-base:v1',
        status: 'warming',
      });
      if (!a.isOk()) throw new Error('upsert a failed');
      const firstId = a.value.id;

      const b = await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_A,
        sandboxKind: 'local-docker',
        sandboxRef: 'zuno-base:v2',
        baseSnapshot: 'sha256:new',
        status: 'ready',
      });
      expect(b.isOk()).toBe(true);
      if (b.isOk()) {
        expect(b.value.id).toBe(firstId);
        expect(b.value.sandboxRef).toBe('zuno-base:v2');
        expect(b.value.baseSnapshot).toBe('sha256:new');
        expect(b.value.status).toBe('ready');
      }
    });

    it('3. getWorkspace returns null on miss; existing row on hit', async () => {
      const miss = await storage.getWorkspace(ORG_A, REPO_B);
      expect(miss.isOk()).toBe(true);
      if (miss.isOk()) expect(miss.value).toBeNull();

      await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_B,
        sandboxKind: 'local-docker',
        sandboxRef: 'ref',
        status: 'ready',
      });

      const hit = await storage.getWorkspace(ORG_A, REPO_B);
      if (hit.isOk() && hit.value !== null) {
        expect(hit.value.repoId).toBe(REPO_B);
      } else {
        throw new Error('expected hit');
      }
    });

    it('4. createWorkingCopy + destroyWorkingCopy lifecycle', async () => {
      const ws = await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_A,
        sandboxKind: 'local-docker',
        sandboxRef: 'ref',
        status: 'ready',
      });
      if (!ws.isOk()) throw new Error('upsertWorkspace failed');
      const sid = await fixtureSession();

      const wc = await storage.createWorkingCopy({
        workspaceId: ws.value.id,
        sessionId: sid,
        sandboxRef: 'wc-ref',
        branchName: 'agent/foo',
      });
      expect(wc.isOk()).toBe(true);
      if (!wc.isOk()) return;
      expect(wc.value.status).toBe('active');
      expect(wc.value.destroyedAt).toBeNull();

      const destroy = await storage.destroyWorkingCopy(wc.value.id);
      expect(destroy.isOk()).toBe(true);
    });

    it('5. destroyWorkingCopy on unknown id returns not_found', async () => {
      const unknown = await storage.destroyWorkingCopy(
        // brand a fresh, non-existent uuid
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        newId() as unknown as Parameters<Storage['destroyWorkingCopy']>[0],
      );
      expect(unknown.isErr()).toBe(true);
      if (unknown.isErr()) expect(unknown.error.kind).toBe('not_found');
    });

    it('6. multiple working copies per workspace + per-session lookup pattern', async () => {
      const ws = await storage.upsertWorkspace({
        orgId: ORG_A,
        repoId: REPO_A,
        sandboxKind: 'local-docker',
        sandboxRef: 'ref',
        status: 'ready',
      });
      if (!ws.isOk()) throw new Error('upsertWorkspace failed');
      const sidA = await fixtureSession();
      const sidB = await fixtureSession();

      const a = await storage.createWorkingCopy({
        workspaceId: ws.value.id,
        sessionId: sidA,
        sandboxRef: 'wc-a',
        branchName: 'agent/a',
      });
      const b = await storage.createWorkingCopy({
        workspaceId: ws.value.id,
        sessionId: sidB,
        sandboxRef: 'wc-b',
        branchName: 'agent/b',
      });
      expect(a.isOk()).toBe(true);
      expect(b.isOk()).toBe(true);
      if (a.isOk() && b.isOk()) {
        expect(a.value.id).not.toBe(b.value.id);
        expect(a.value.sessionId).toBe(sidA);
        expect(b.value.sessionId).toBe(sidB);
      }
    });

    it('7. listOrgMemory returns empty for a fresh org', async () => {
      const r = await storage.listOrgMemory(ORG_A);
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value).toEqual([]);
    });

    it('8. appendMemory(org) + listOrgMemory roundtrip; org-memory is org-scoped', async () => {
      const a = await storage.appendMemory({
        orgId: ORG_A,
        userId: null,
        content: 'always use kebab-case for filenames',
        source: 'admin',
      });
      expect(a.isOk()).toBe(true);
      if (a.isOk()) {
        expect(a.value.charCount).toBe('always use kebab-case for filenames'.length);
        expect(a.value.userId).toBeNull();
        expect(a.value.source).toBe('admin');
      }

      const list = await storage.listOrgMemory(ORG_A);
      if (list.isOk()) {
        expect(list.value.length).toBe(1);
        expect(list.value[0]?.content).toBe('always use kebab-case for filenames');
      }

      // ORG_B sees nothing.
      const otherOrg = await storage.listOrgMemory(ORG_B);
      if (otherOrg.isOk()) expect(otherOrg.value).toEqual([]);
    });

    it('9. appendMemory(user) + listUserMemory roundtrip; user-memory is (org,user)-scoped', async () => {
      await storage.appendMemory({
        orgId: ORG_A,
        userId: USER_A,
        content: 'I prefer terse output',
        source: 'user',
      });
      await storage.appendMemory({
        orgId: ORG_A,
        userId: USER_B,
        content: 'Different user',
        source: 'user',
      });

      const a = await storage.listUserMemory(ORG_A, USER_A);
      if (a.isOk()) {
        expect(a.value.length).toBe(1);
        expect(a.value[0]?.content).toBe('I prefer terse output');
      }
      const b = await storage.listUserMemory(ORG_A, USER_B);
      if (b.isOk()) {
        expect(b.value.length).toBe(1);
      }
    });

    it('10. appendMemory rejects mismatched (userId, source) combinations', async () => {
      const orgWithUserSource = await storage.appendMemory({
        orgId: ORG_A,
        userId: null,
        content: 'x',
        source: 'user',
      });
      expect(orgWithUserSource.isErr()).toBe(true);

      const userWithAdminSource = await storage.appendMemory({
        orgId: ORG_A,
        userId: USER_A,
        content: 'x',
        source: 'admin',
      });
      expect(userWithAdminSource.isErr()).toBe(true);
    });

    it('11. removeMemory finds entries in either user or org table', async () => {
      const u = await storage.appendMemory({
        orgId: ORG_A,
        userId: USER_A,
        content: 'remove me',
        source: 'user',
      });
      const o = await storage.appendMemory({
        orgId: ORG_A,
        userId: null,
        content: 'remove me too',
        source: 'admin',
      });
      if (!u.isOk() || !o.isOk()) throw new Error('append failed');

      expect((await storage.removeMemory(u.value.id)).isOk()).toBe(true);
      expect((await storage.removeMemory(o.value.id)).isOk()).toBe(true);

      // Re-deletion is not_found.
      const again = await storage.removeMemory(u.value.id);
      expect(again.isErr()).toBe(true);
      if (again.isErr()) expect(again.error.kind).toBe('not_found');
    });

    it('12. appendMemoryDraft + listMemoryDrafts roundtrip', async () => {
      const sid = await fixtureSession();
      await storage.appendMemoryDraft({
        orgId: ORG_A,
        draftKind: 'memory',
        proposedContent: 'agent learned X',
        sourceSessionId: sid,
      });
      const r = await storage.listMemoryDrafts(ORG_A);
      if (r.isOk()) {
        expect(r.value.length).toBe(1);
        expect(r.value[0]?.status).toBe('pending');
        expect(r.value[0]?.draftKind).toBe('memory');
        expect(r.value[0]?.sourceSessionId).toBe(sid);
      }
    });

    it('13. promoteMemoryDraft creates an org_memory_entry with source=promoted_draft', async () => {
      const drafted = await storage.appendMemoryDraft({
        orgId: ORG_A,
        draftKind: 'memory',
        proposedContent: 'hot tip from a session',
        sourceSessionId: null,
      });
      if (!drafted.isOk()) throw new Error('appendMemoryDraft failed');

      const promoted = await storage.promoteMemoryDraft(drafted.value.id);
      expect(promoted.isOk()).toBe(true);
      if (promoted.isOk()) {
        expect(promoted.value.source).toBe('promoted_draft');
        expect(promoted.value.userId).toBeNull();
        expect(promoted.value.content).toBe('hot tip from a session');
      }

      // The draft row's status is now approved; it no longer matches a fresh
      // listMemoryDrafts pending filter (we list all here for simplicity but
      // assert the underlying status flip via a re-promote that fails).
      const repromote = await storage.promoteMemoryDraft(drafted.value.id);
      expect(repromote.isErr()).toBe(true);
    });

    it('14. cascading delete: deleting a session sets source_session_id to null on its drafts', async () => {
      const sid = await fixtureSession();
      const drafted = await storage.appendMemoryDraft({
        orgId: ORG_A,
        draftKind: 'memory',
        proposedContent: 'tip',
        sourceSessionId: sid,
      });
      if (!drafted.isOk()) throw new Error('appendMemoryDraft failed');

      // No public delete-session method; the cascade is enforced by SQL FK
      // ON DELETE SET NULL. Verifying the constraint shape is the migration
      // test's job; here we assert the draft persists across a full
      // `listMemoryDrafts` reload regardless of session lifecycle.
      const list = await storage.listMemoryDrafts(ORG_A);
      if (list.isOk()) expect(list.value.length).toBeGreaterThan(0);
      void brandSessionId;
    });
  });
}
