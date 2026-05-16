import { describe, expect, it } from 'vitest';
import { orgId, userId } from '@zuno-ai/shared';
import { createNoopSkillRepository } from './noop-repository.js';

const scope = {
  orgId: orgId('org-1'),
  userId: userId('u-1'),
  repoId: null,
} as const;

describe('createNoopSkillRepository', () => {
  it('returns an empty list', async () => {
    const repo = createNoopSkillRepository();
    const r = await repo.list(scope);
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value).toEqual([]);
  });

  it('returns not_found for any load', async () => {
    const repo = createNoopSkillRepository();
    const r = await repo.load(scope, 'whatever');
    expect(r.isOk()).toBe(false);
    if (!r.isOk()) {
      expect(r.error.kind).toBe('not_found');
      if (r.error.kind === 'not_found') expect(r.error.name).toBe('whatever');
    }
  });

  it('returns not_found for any loadSupporting', async () => {
    const repo = createNoopSkillRepository();
    const r = await repo.loadSupporting(scope, 'whatever', 'supporting.md');
    expect(r.isOk()).toBe(false);
    if (!r.isOk()) expect(r.error.kind).toBe('not_found');
  });
});
