/**
 * SDK consumer smoke test — packs `@zuno-ai/sdk` and consumes it from a
 * scratch directory, mimicking what a real downstream installer sees.
 *
 * Two legs:
 *   1. **Memory mode (always runs):** `createZuno({ model })` with no
 *      `database` config. Verifies `zuno.chat` is a function and the
 *      in-memory storage path boots. Falls back to a shape-only assertion
 *      when `ANTHROPIC_API_KEY` isn't set; with the key, exercises a real
 *      `zuno.chat()` call end-to-end.
 *   2. **Postgres mode (always runs the install + boot; LLM call only with
 *      ANTHROPIC_API_KEY):** spins up Postgres via testcontainers,
 *      configures `database.runMigrations: true`, and re-verifies the
 *      classic `createSession` + `runTurn` shape.
 *
 * Without ANTHROPIC_API_KEY the script still exits 0 — pack/install and
 * boot work for both backends — so CI without secrets gets a shape signal.
 */

import { execSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';

const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

function step(label: string): void {
  process.stdout.write(`\n▸ ${label}\n`);
}

function fail(reason: string): never {
  process.stderr.write(`✗ ${reason}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  step('pack @zuno-ai/sdk and its workspace deps');
  const PACK_ORDER = [
    '@zuno-ai/shared',
    '@zuno-ai/storage',
    '@zuno-ai/memory',
    '@zuno-ai/skills',
    '@zuno-ai/sandbox',
    '@zuno-ai/sandbox-direct-system',
    '@zuno-ai/sandbox-local-docker',
    '@zuno-ai/sandbox-daytona',
    '@zuno-ai/observability',
    '@zuno-ai/agent-loop',
    '@zuno-ai/ai-sdk-stream',
    '@zuno-ai/sdk',
  ];

  const packDir = mkdtempSync(join(tmpdir(), 'zuno-smoke-pack-'));
  for (const name of PACK_ORDER) {
    execSync(`pnpm --filter ${name} pack --pack-destination "${packDir}"`, {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }
  const tarballs = readdirSync(packDir).filter((f) => f.endsWith('.tgz'));
  if (tarballs.length !== PACK_ORDER.length) {
    fail(`expected ${String(PACK_ORDER.length)} tarballs, got ${String(tarballs.length)}: ${tarballs.join(', ')}`);
  }

  step('install tarballs into a fresh consumer project');
  const consumerDir = mkdtempSync(join(tmpdir(), 'zuno-smoke-consumer-'));
  mkdirSync(consumerDir, { recursive: true });
  const resolutions: Record<string, string> = {};
  for (const t of tarballs) {
    const abs = join(packDir, t);
    const match = t.match(/^zuno-(.+?)-\d/);
    if (match === null) fail(`could not parse tarball name: ${t}`);
    const name = `@zuno-ai/${match[1]!}`;
    resolutions[name] = `file:${abs}`;
  }
  writeFileSync(
    join(consumerDir, 'package.json'),
    JSON.stringify(
      {
        name: 'zuno-smoke-consumer',
        version: '0.0.0',
        private: true,
        type: 'module',
        dependencies: {
          ...resolutions,
          ai: '6.0.168',
          'drizzle-orm': '^0.36.0',
          pg: '^8.13.0',
          neverthrow: '^8.1.0',
          '@ai-sdk/anthropic': '^3.0.71',
        },
      },
      null,
      2,
    ) + '\n',
  );
  execSync('pnpm install --ignore-workspace', { cwd: consumerDir, stdio: 'inherit' });

  const hasAnthropicKey = process.env.ANTHROPIC_API_KEY !== undefined && process.env.ANTHROPIC_API_KEY !== '';

  step('memory-mode hello-world: createZuno({ model }) without database');
  const memoryEntry = join(consumerDir, 'consumer-memory.mjs');
  writeFileSync(
    memoryEntry,
    `
import { createZuno } from '@zuno-ai/sdk';
import { anthropic } from '@ai-sdk/anthropic';

const hasKey = ${JSON.stringify(hasAnthropicKey)};

const zuno = await createZuno({
  model: anthropic('claude-haiku-4.5'),
});

if (typeof zuno.chat !== 'function') {
  console.error('FAIL: zuno.chat is not a function');
  process.exit(1);
}
if (typeof zuno.stream !== 'function') {
  console.error('FAIL: zuno.stream is not a function');
  process.exit(1);
}
if (typeof zuno.reset !== 'function') {
  console.error('FAIL: zuno.reset is not a function');
  process.exit(1);
}
console.log('OK: createZuno({ model }) returned a ZunoClient with chat/stream/reset');

if (!hasKey) {
  console.log('OK: skipping real zuno.chat() call — ANTHROPIC_API_KEY not set');
  await zuno.shutdown();
  process.exit(0);
}

const reply = await zuno.chat('Reply with exactly the word: pong.');
if (typeof reply !== 'string' || reply.length === 0) {
  console.error('FAIL: zuno.chat returned empty/non-string:', JSON.stringify(reply));
  process.exit(1);
}
console.log('OK: zuno.chat() reply =', JSON.stringify(reply));
await zuno.shutdown();
console.log('MEMORY-MODE SMOKE PASSED');
`,
  );
  execSync(`node ${memoryEntry}`, { cwd: consumerDir, stdio: 'inherit' });

  step('boot Postgres testcontainer for production-mode leg');
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const databaseUrl = container.getConnectionUri();

  try {
    step('postgres-mode: createZuno + applyMigrations + createSession + runTurn');
    const postgresEntry = join(consumerDir, 'consumer-postgres.mjs');
    writeFileSync(
      postgresEntry,
      `
import { createZuno } from '@zuno-ai/sdk';
import { anthropic } from '@ai-sdk/anthropic';
import { orgId, userId, newId } from '@zuno-ai/shared';

const hasKey = ${JSON.stringify(hasAnthropicKey)};

const zuno = await createZuno({
  database: { connectionString: ${JSON.stringify(databaseUrl)}, runMigrations: true },
  model: anthropic('claude-haiku-4.5'),
  sandbox: { kind: 'direct-system' },
});

if (typeof zuno.runTurn !== 'function') {
  console.error('FAIL: zuno.runTurn is not a function');
  process.exit(1);
}
console.log('OK: createZuno({ database, model }) returned a ZunoClient');

if (!hasKey) {
  console.log('OK: skipping runTurn leg — ANTHROPIC_API_KEY not set');
  await zuno.shutdown();
  process.exit(0);
}

const ORG = orgId(newId());
const USER = userId(newId());
const session = await zuno.createSession({
  orgId: ORG,
  actor: { kind: 'user', userId: USER },
});
if (!session.isOk()) { console.error('FAIL: createSession', session.error); process.exit(1); }
console.log('OK: createSession', session.value.id);

await zuno.storage.appendMessage({
  sessionId: session.value.id,
  role: 'user',
  parts: [{ type: 'text', text: 'Reply with exactly the word: pong.' }],
});

const turn = await zuno.runTurn({ sessionId: session.value.id });
if (!turn.isOk()) { console.error('FAIL: runTurn', turn.error); process.exit(1); }
console.log('OK: runTurn outcome=' + turn.value.outcome.kind);
if (turn.value.outcome.kind === 'failed') { process.exit(1); }

await zuno.shutdown();
console.log('POSTGRES-MODE SMOKE PASSED');
`,
    );
    execSync(`node ${postgresEntry}`, { cwd: consumerDir, stdio: 'inherit' });
  } finally {
    await container.stop();
  }
}

void main().catch((e: unknown) => {
  fail(e instanceof Error ? e.stack ?? e.message : String(e));
});
