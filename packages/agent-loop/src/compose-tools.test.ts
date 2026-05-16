import { describe, expect, it } from 'vitest';
import { ok } from 'neverthrow';
import { z } from 'zod';
import type { Tool } from '@zuno-ai/shared';
import { composeToolList } from './compose-tools.js';

function makeTool(name: string): Tool {
  return {
    name,
    description: `${name} tool`,
    inputSchema: z.object({}),
    outputSchema: z.object({}),
    execute: () => Promise.resolve(ok({})),
  };
}

const BUILTINS: readonly Tool[] = [
  makeTool('todo_write'),
  makeTool('read'),
  makeTool('write'),
  makeTool('bash'),
  makeTool('delegate_task'),
];
const MEMORY: readonly Tool[] = [makeTool('memory')];
const EXTRA: readonly Tool[] = [makeTool('kepler.sql.inspect')];

describe('composeToolList', () => {
  it('returns built-ins + memory + extras in that order by default', () => {
    const tools = composeToolList({
      builtinTools: BUILTINS,
      memoryTools: MEMORY,
      extraTools: EXTRA,
    });
    expect(tools.map((t) => t.name)).toEqual([
      'todo_write',
      'read',
      'write',
      'bash',
      'delegate_task',
      'memory',
      'kepler.sql.inspect',
    ]);
  });

  it('builtinAllowList restricts which built-ins are registered', () => {
    const tools = composeToolList({
      builtinTools: BUILTINS,
      memoryTools: MEMORY,
      extraTools: [],
      builtinAllowList: ['read', 'write'],
    });
    expect(tools.map((t) => t.name)).toEqual(['read', 'write', 'memory']);
  });

  it('omits built-ins not on the allowlist (delegate_task example)', () => {
    const tools = composeToolList({
      builtinTools: BUILTINS,
      memoryTools: MEMORY,
      extraTools: EXTRA,
      builtinAllowList: ['todo_write', 'read', 'write', 'bash'],
    });
    const names = tools.map((t) => t.name);
    expect(names).not.toContain('delegate_task');
    expect(names).toContain('memory');
    expect(names).toContain('kepler.sql.inspect');
  });

  it('builtinAllowList=[] drops every built-in but keeps memory + extras', () => {
    const tools = composeToolList({
      builtinTools: BUILTINS,
      memoryTools: MEMORY,
      extraTools: EXTRA,
      builtinAllowList: [],
    });
    expect(tools.map((t) => t.name)).toEqual(['memory', 'kepler.sql.inspect']);
  });

  it('omitting allowlist keeps every built-in (default behavior)', () => {
    const tools = composeToolList({
      builtinTools: BUILTINS,
      memoryTools: MEMORY,
      extraTools: [],
    });
    expect(tools.map((t) => t.name)).toEqual([
      'todo_write',
      'read',
      'write',
      'bash',
      'delegate_task',
      'memory',
    ]);
  });
});
