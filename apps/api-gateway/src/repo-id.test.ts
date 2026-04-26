import { describe, expect, it } from 'vitest';
import { parseRepoUrl } from './repo-id.js';

describe('parseRepoUrl', () => {
  it('parses https://github.com/owner/name', () => {
    const r = parseRepoUrl('https://github.com/zuno/sample');
    expect(r).not.toBeNull();
    if (r === null) return;
    expect(r.githubOwner).toBe('zuno');
    expect(r.githubName).toBe('sample');
    expect(typeof r.repoId).toBe('string');
  });

  it('parses https://github.com/owner/name.git', () => {
    const r = parseRepoUrl('https://github.com/zuno/sample.git');
    expect(r?.githubName).toBe('sample');
  });

  it('parses git@github.com:owner/name.git', () => {
    const r = parseRepoUrl('git@github.com:zuno/sample.git');
    expect(r?.githubOwner).toBe('zuno');
    expect(r?.githubName).toBe('sample');
  });

  it('parses bare github.com/owner/name', () => {
    const r = parseRepoUrl('github.com/zuno/sample');
    expect(r?.githubName).toBe('sample');
  });

  it('returns null on non-github URLs', () => {
    expect(parseRepoUrl('https://gitlab.com/foo/bar')).toBeNull();
    expect(parseRepoUrl('not a url')).toBeNull();
    expect(parseRepoUrl('')).toBeNull();
  });

  it('produces a stable RepoId for the same owner/name (case-insensitive)', () => {
    const a = parseRepoUrl('https://github.com/Zuno/Sample');
    const b = parseRepoUrl('https://github.com/zuno/sample.git');
    const c = parseRepoUrl('git@github.com:zuno/sample');
    expect(a?.repoId).toBe(b?.repoId);
    expect(b?.repoId).toBe(c?.repoId);
  });

  it('produces different RepoIds for different repos', () => {
    const a = parseRepoUrl('https://github.com/zuno/a');
    const b = parseRepoUrl('https://github.com/zuno/b');
    expect(a?.repoId).not.toBe(b?.repoId);
  });

  it('produces a valid uuid-shaped string', () => {
    const r = parseRepoUrl('https://github.com/zuno/sample');
    if (r === null) throw new Error('expected parsed');
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    expect(uuidRe.test(String(r.repoId))).toBe(true);
  });
});
