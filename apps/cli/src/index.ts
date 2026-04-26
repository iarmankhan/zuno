#!/usr/bin/env tsx
import { parseArgv, HELP_TEXT, type ParsedCommand } from './argv.js';
import { ZunoClient } from './client.js';
import { formatEvent } from './event-formatter.js';

const DEFAULT_BASE_URL = 'http://localhost:8080';

interface Env {
  readonly baseUrl: string;
  readonly authToken: string;
}

function loadEnv(): Env {
  return {
    baseUrl: process.env['ZUNO_API_URL'] ?? DEFAULT_BASE_URL,
    authToken: process.env['ZUNO_AUTH_TOKEN'] ?? 'dev-token',
  };
}

async function main(): Promise<number> {
  const cmd = parseArgv(process.argv.slice(2));
  if (cmd.kind === 'help') {
    process.stdout.write(HELP_TEXT);
    return 0;
  }
  if (cmd.kind === 'error') {
    process.stderr.write(`error: ${cmd.reason}\n\n${HELP_TEXT}`);
    return 2;
  }
  const env = loadEnv();
  const client = new ZunoClient({ baseUrl: env.baseUrl, authToken: env.authToken });
  return await dispatch(cmd, client);
}

async function dispatch(cmd: ParsedCommand, client: ZunoClient): Promise<number> {
  if (cmd.kind === 'run') {
    const repoUrl = cmd.repoUrl ?? process.env['ZUNO_DEFAULT_REPO'] ?? null;
    if (repoUrl === null) {
      process.stderr.write(
        'error: zuno run requires --repo <github-url> (or set ZUNO_DEFAULT_REPO)\n',
      );
      return 2;
    }
    const created = await client.createRun({
      prompt: cmd.task,
      repoUrl,
      ...(cmd.defaultBranch !== null ? { defaultBranch: cmd.defaultBranch } : {}),
      ...(cmd.iterationBudget !== null ? { iterationBudget: cmd.iterationBudget } : {}),
    });
    process.stdout.write(`session ${created.sessionId}\n`);
    return await tail(client, created.sessionId, null);
  }
  if (cmd.kind === 'follow') {
    return await tail(client, cmd.sessionId, cmd.after);
  }
  if (cmd.kind === 'runs-list') {
    const runs = await client.listRuns(cmd.limit);
    if (runs.length === 0) {
      process.stdout.write('(no runs)\n');
      return 0;
    }
    for (const r of runs) {
      process.stdout.write(`${r.id}  ${r.state.kind.padEnd(10)} ${r.startedAt}\n`);
    }
    return 0;
  }
  return 0;
}

async function tail(client: ZunoClient, sessionId: string, after: number | null): Promise<number> {
  for await (const sse of client.streamEvents(sessionId, after)) {
    const formatted = formatEvent({ kind: sse.event, payload: sse.data });
    if (formatted === null) continue;
    process.stdout.write(`${formatted.line}\n`);
    if (formatted.terminal !== null) {
      return formatted.terminal === 'completed' ? 0 : 1;
    }
  }
  return 0;
}

main().then(
  (code) => {
    process.exit(code);
  },
  (e: unknown) => {
    const reason = e instanceof Error ? e.message : String(e);
    process.stderr.write(`zuno: ${reason}\n`);
    process.exit(1);
  },
);
