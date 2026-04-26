import { describe, expect, it } from 'vitest';
import { parseArgv } from './argv.js';

describe('parseArgv', () => {
  it('returns help with no args', () => {
    expect(parseArgv([])).toEqual({ kind: 'help' });
  });

  it('returns help on --help', () => {
    expect(parseArgv(['--help'])).toEqual({ kind: 'help' });
    expect(parseArgv(['help'])).toEqual({ kind: 'help' });
  });

  it('parses run with task', () => {
    expect(parseArgv(['run', 'fix the failing test'])).toEqual({
      kind: 'run',
      task: 'fix the failing test',
      iterationBudget: null,
      repoUrl: null,
      defaultBranch: null,
    });
  });

  it('parses run with --budget', () => {
    expect(parseArgv(['run', 'task', '--budget', '50'])).toEqual({
      kind: 'run',
      task: 'task',
      iterationBudget: 50,
      repoUrl: null,
      defaultBranch: null,
    });
  });

  it('parses run with --repo and --branch', () => {
    expect(parseArgv(['run', 'fix it', '--repo', 'https://github.com/zuno/sample', '--branch', 'main'])).toEqual({
      kind: 'run',
      task: 'fix it',
      iterationBudget: null,
      repoUrl: 'https://github.com/zuno/sample',
      defaultBranch: 'main',
    });
  });

  it('parses run with --repo and --budget combined', () => {
    expect(parseArgv(['run', 'task', '--repo', 'https://github.com/a/b', '--budget', '100'])).toEqual({
      kind: 'run',
      task: 'task',
      iterationBudget: 100,
      repoUrl: 'https://github.com/a/b',
      defaultBranch: null,
    });
  });

  it('errors on run without task', () => {
    const r = parseArgv(['run']);
    expect(r.kind).toBe('error');
  });

  it('errors on --budget without value', () => {
    const r = parseArgv(['run', 'task', '--budget']);
    expect(r.kind).toBe('error');
  });

  it('errors on non-integer --budget', () => {
    const r = parseArgv(['run', 'task', '--budget', 'abc']);
    expect(r.kind).toBe('error');
  });

  it('parses follow with session id', () => {
    expect(parseArgv(['follow', 'sess-123'])).toEqual({
      kind: 'follow',
      sessionId: 'sess-123',
      after: null,
    });
  });

  it('parses follow with --after', () => {
    expect(parseArgv(['follow', 'sess-123', '--after', '42'])).toEqual({
      kind: 'follow',
      sessionId: 'sess-123',
      after: 42,
    });
  });

  it('parses runs list with --limit', () => {
    expect(parseArgv(['runs', 'list', '--limit', '10'])).toEqual({
      kind: 'runs-list',
      limit: 10,
    });
  });

  it('errors on runs without list', () => {
    const r = parseArgv(['runs']);
    expect(r.kind).toBe('error');
  });

  it('errors on unknown command', () => {
    const r = parseArgv(['oddball']);
    expect(r.kind).toBe('error');
  });
});
