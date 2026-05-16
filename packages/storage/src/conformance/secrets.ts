import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orgId, userId } from '@zuno-ai/shared';
import type { ConformanceFactory } from './index.js';
import type { Storage } from '../interface/index.js';

const ORG_A = orgId('00000000-0000-7000-8000-000000000a01');
const ORG_B = orgId('00000000-0000-7000-8000-000000000a02');
const USER_A = userId('00000000-0000-7000-8000-000000000a10');

export function runSecretsConformance(factory: ConformanceFactory): void {
  describe('Storage conformance: org_secrets', () => {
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

    it('1. setOrgSecret + getOrgSecrets roundtrip (single secret)', async () => {
      const set = await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'GH_TOKEN',
        value: 'ghp_abc123',
        createdBy: USER_A,
      });
      expect(set.isOk()).toBe(true);

      const got = await storage.getOrgSecrets(ORG_A);
      expect(got.isOk()).toBe(true);
      if (got.isOk()) {
        expect(got.value).toEqual({ GH_TOKEN: 'ghp_abc123' });
      }
    });

    it('2. setOrgSecret upsert overwrites existing value (same name)', async () => {
      await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'API_KEY',
        value: 'v1',
        createdBy: USER_A,
      });
      const upd = await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'API_KEY',
        value: 'v2-rotated',
        createdBy: USER_A,
      });
      expect(upd.isOk()).toBe(true);

      const got = await storage.getOrgSecrets(ORG_A);
      if (got.isOk()) {
        expect(got.value['API_KEY']).toBe('v2-rotated');
      }
    });

    it('3. multiple secrets are returned as a single map', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'A', value: '1', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_A, name: 'B', value: '2', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_A, name: 'C', value: '3', createdBy: USER_A });

      const got = await storage.getOrgSecrets(ORG_A);
      if (got.isOk()) {
        expect(got.value).toEqual({ A: '1', B: '2', C: '3' });
      }
    });

    it('4. secrets are org-scoped (ORG_B does not see ORG_A secrets)', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'SECRET', value: 'a', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_B, name: 'SECRET', value: 'b', createdBy: USER_A });

      const a = await storage.getOrgSecrets(ORG_A);
      const b = await storage.getOrgSecrets(ORG_B);
      if (a.isOk()) expect(a.value).toEqual({ SECRET: 'a' });
      if (b.isOk()) expect(b.value).toEqual({ SECRET: 'b' });
    });

    it('5. listOrgSecretNames returns names only (no values), sorted', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'ZED', value: 'z', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_A, name: 'ALPHA', value: 'a', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_A, name: 'MID', value: 'm', createdBy: USER_A });

      const names = await storage.listOrgSecretNames(ORG_A);
      expect(names.isOk()).toBe(true);
      if (names.isOk()) {
        expect(names.value).toEqual(['ALPHA', 'MID', 'ZED']);
      }
    });

    it('6. removeOrgSecret hides the secret from getOrgSecrets and listOrgSecretNames', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'GONE', value: 'x', createdBy: USER_A });
      await storage.setOrgSecret({ orgId: ORG_A, name: 'STAY', value: 'y', createdBy: USER_A });

      const rm = await storage.removeOrgSecret(ORG_A, 'GONE');
      expect(rm.isOk()).toBe(true);

      const got = await storage.getOrgSecrets(ORG_A);
      if (got.isOk()) {
        expect(got.value).toEqual({ STAY: 'y' });
      }
      const names = await storage.listOrgSecretNames(ORG_A);
      if (names.isOk()) expect(names.value).toEqual(['STAY']);
    });

    it('7. removeOrgSecret on missing name returns not_found', async () => {
      const rm = await storage.removeOrgSecret(ORG_A, 'NEVER_SET');
      expect(rm.isErr()).toBe(true);
      if (rm.isErr()) expect(rm.error.kind).toBe('not_found');
    });

    it('8. removeOrgSecret on already-soft-deleted name returns not_found', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'ONCE', value: 'x', createdBy: USER_A });
      const first = await storage.removeOrgSecret(ORG_A, 'ONCE');
      expect(first.isOk()).toBe(true);
      const second = await storage.removeOrgSecret(ORG_A, 'ONCE');
      expect(second.isErr()).toBe(true);
      if (second.isErr()) expect(second.error.kind).toBe('not_found');
    });

    it('9. setOrgSecret after soft-delete revives the row with the new value', async () => {
      await storage.setOrgSecret({ orgId: ORG_A, name: 'REVIVE', value: 'old', createdBy: USER_A });
      await storage.removeOrgSecret(ORG_A, 'REVIVE');

      const before = await storage.getOrgSecrets(ORG_A);
      if (before.isOk()) expect(before.value['REVIVE']).toBeUndefined();

      const reset = await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'REVIVE',
        value: 'new',
        createdBy: USER_A,
      });
      expect(reset.isOk()).toBe(true);

      const after = await storage.getOrgSecrets(ORG_A);
      if (after.isOk()) expect(after.value['REVIVE']).toBe('new');
    });

    it('10. invalid secret names are rejected with invariant_violation', async () => {
      const cases = [
        'lowercase',
        '1LEADING_DIGIT',
        'HAS-DASH',
        'HAS SPACE',
        '',
        'A'.repeat(65),
      ];
      for (const name of cases) {
        const r = await storage.setOrgSecret({
          orgId: ORG_A,
          name,
          value: 'x',
          createdBy: USER_A,
        });
        expect(r.isErr()).toBe(true);
        if (r.isErr()) expect(r.error.kind).toBe('invariant_violation');
      }
    });

    it('11. valid edge-case names are accepted (single letter, exactly 64 chars, underscores, digits)', async () => {
      const cases = ['A', 'A'.repeat(64), 'WITH_UNDERSCORE', 'A1B2C3'];
      for (const name of cases) {
        const r = await storage.setOrgSecret({
          orgId: ORG_A,
          name,
          value: 'x',
          createdBy: USER_A,
        });
        expect(r.isOk()).toBe(true);
      }
    });

    it('12. getOrgSecrets on org with no secrets returns empty map', async () => {
      const r = await storage.getOrgSecrets(ORG_A);
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value).toEqual({});
    });

    it('13. listOrgSecretNames on org with no secrets returns empty array', async () => {
      const r = await storage.listOrgSecretNames(ORG_A);
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value).toEqual([]);
    });

    it('14. values with newlines and non-ASCII roundtrip intact', async () => {
      const value = '-----BEGIN KEY-----\nline1\nline2 — ßøµ\n-----END KEY-----\n';
      await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'SSH_KEY',
        value,
        createdBy: USER_A,
      });
      const got = await storage.getOrgSecrets(ORG_A);
      if (got.isOk()) expect(got.value['SSH_KEY']).toBe(value);
    });

    it('15. empty-string value is allowed (rare, but valid)', async () => {
      await storage.setOrgSecret({
        orgId: ORG_A,
        name: 'EMPTY',
        value: '',
        createdBy: USER_A,
      });
      const got = await storage.getOrgSecrets(ORG_A);
      if (got.isOk()) expect(got.value['EMPTY']).toBe('');
    });
  });
}
