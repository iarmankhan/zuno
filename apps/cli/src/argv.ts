export type ParsedCommand =
  | {
      readonly kind: 'run';
      readonly task: string;
      readonly iterationBudget: number | null;
      readonly repoUrl: string | null;
      readonly defaultBranch: string | null;
    }
  | { readonly kind: 'follow'; readonly sessionId: string; readonly after: number | null }
  | { readonly kind: 'runs-list'; readonly limit: number | null }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly reason: string };

export function parseArgv(argv: readonly string[]): ParsedCommand {
  const args = [...argv];
  const cmd = args.shift();
  if (cmd === undefined || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    return { kind: 'help' };
  }
  if (cmd === 'run') {
    const task = takePositional(args);
    if (task === null) return { kind: 'error', reason: 'run requires a task description' };
    const budget = takeNumberFlag(args, '--budget');
    if (budget instanceof Error) return { kind: 'error', reason: budget.message };
    const repoUrl = takeStringFlag(args, '--repo');
    if (repoUrl instanceof Error) return { kind: 'error', reason: repoUrl.message };
    const defaultBranch = takeStringFlag(args, '--branch');
    if (defaultBranch instanceof Error) return { kind: 'error', reason: defaultBranch.message };
    return { kind: 'run', task, iterationBudget: budget, repoUrl, defaultBranch };
  }
  if (cmd === 'follow') {
    const sid = takePositional(args);
    if (sid === null) return { kind: 'error', reason: 'follow requires a session id' };
    const after = takeNumberFlag(args, '--after');
    if (after instanceof Error) return { kind: 'error', reason: after.message };
    return { kind: 'follow', sessionId: sid, after };
  }
  if (cmd === 'runs') {
    const sub = takePositional(args);
    if (sub !== 'list') return { kind: 'error', reason: 'usage: zuno runs list' };
    const limit = takeNumberFlag(args, '--limit');
    if (limit instanceof Error) return { kind: 'error', reason: limit.message };
    return { kind: 'runs-list', limit };
  }
  return { kind: 'error', reason: `unknown command: ${cmd}` };
}

function takePositional(args: string[]): string | null {
  const i = args.findIndex((a) => !a.startsWith('-'));
  if (i === -1) return null;
  const v = args[i] ?? null;
  args.splice(i, 1);
  return v;
}

function takeNumberFlag(args: string[], flag: string): number | null | Error {
  const i = args.indexOf(flag);
  if (i === -1) return null;
  const raw = args[i + 1];
  if (raw === undefined) return new Error(`${flag} requires a value`);
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n)) return new Error(`${flag} must be an integer`);
  args.splice(i, 2);
  return n;
}

function takeStringFlag(args: string[], flag: string): string | null | Error {
  const i = args.indexOf(flag);
  if (i === -1) return null;
  const raw = args[i + 1];
  if (raw === undefined) return new Error(`${flag} requires a value`);
  args.splice(i, 2);
  return raw;
}

export const HELP_TEXT = `zuno — coding agent CLI

usage:
  zuno run "<task description>" --repo <github-url> [--branch <name>] [--budget <n>]
  zuno follow <sessionId> [--after <seq>]
  zuno runs list [--limit <n>]
  zuno help

env:
  ZUNO_API_URL    api-gateway base URL (default http://localhost:8080)
  ZUNO_AUTH_TOKEN bearer token (M1 dev mode accepts any non-empty value)
  ZUNO_DEFAULT_REPO fallback repo URL when --repo isn't passed
`;
