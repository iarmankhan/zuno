import { describe, expect, it } from 'vitest';
import { repoId } from '@zuno/shared';
import {
  DEV_ORG_ID,
  DEV_USER_ID,
  authenticate,
  authorize,
  canAccessRepo,
  verifyInternalToken,
} from './index.js';

describe('M1 auth stub', () => {
  describe('authenticate', () => {
    it('returns the hardcoded dev user identity when devBypass=true', async () => {
      const r = await authenticate('any-non-empty-token', { devBypass: true });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) {
        expect(r.value.kind).toBe('user');
        if (r.value.kind === 'user') {
          expect(r.value.userId).toBe(DEV_USER_ID);
          expect(r.value.orgId).toBe(DEV_ORG_ID);
          expect(r.value.role).toBe('org_admin');
        }
      }
    });

    it('returns invalid_token on empty bearer when devBypass=true', async () => {
      const r = await authenticate('   ', { devBypass: true });
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('invalid_token');
    });

    it('returns unavailable when devBypass is not set', async () => {
      const r = await authenticate('whatever', {});
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('unavailable');
    });
  });

  describe('authorize', () => {
    it('always allows in M1 dev mode', async () => {
      const r = await authorize(
        {
          actor: { kind: 'user', userId: DEV_USER_ID },
          op: 'delete',
          resource: { kind: 'session', id: 'whatever' },
        },
        { devBypass: true },
      );
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.allow).toBe(true);
    });
  });

  describe('canAccessRepo', () => {
    it('returns ok(true) for any repo permission in M1', async () => {
      const r = await canAccessRepo(
        { kind: 'user', userId: DEV_USER_ID },
        repoId('00000000-0000-7000-8000-000000000099'),
        'write',
        {},
      );
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value).toBe(true);
    });
  });

  describe('verifyInternalToken', () => {
    const cfg = { internalToken: 'super-secret-cron-key' };

    it('accepts the matching token and returns the SA identity', () => {
      const r = verifyInternalToken('super-secret-cron-key', cfg);
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.kind).toBe('service_account');
    });

    it('rejects a mismatched token', () => {
      const r = verifyInternalToken('wrong', cfg);
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('invalid_token');
    });

    it('rejects null/undefined/empty token', () => {
      expect(verifyInternalToken(null, cfg).isErr()).toBe(true);
      expect(verifyInternalToken(undefined, cfg).isErr()).toBe(true);
      expect(verifyInternalToken('', cfg).isErr()).toBe(true);
    });

    it('returns unavailable when internalToken not configured', () => {
      const r = verifyInternalToken('something', {});
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('unavailable');
    });
  });
});
