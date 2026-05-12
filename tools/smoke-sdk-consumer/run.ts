/**
 * SDK consumer smoke test — packs `@zuno/sdk` and consumes it from a
 * scratch directory, mimicking what a real downstream installer sees.
 *
 * Acceptance criteria from `issues/55-publish-zuno-as-embeddable-sdk-package.md`:
 *   - `pnpm add @zuno/sdk ai drizzle-orm pg` (simulated via the tarball)
 *     followed by `createZuno(...)` compiles, runs, and successfully
 *     completes one `runTurn` against a non-trivial prompt.
 *
 * Skipped without ANTHROPIC_API_KEY (the real-model leg). Without the
 * key the script exits 0 after asserting the local pack/install path
 * works, so CI without secrets still gets a build-shape signal.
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
  step('pack @zuno/sdk and its workspace deps');
  // `pnpm pack` on the root with --recursive --filter would pack each
  // package separately into a single tarball directory. For a smoke test
  // we just need the SDK + the packages it imports at runtime.
  const PACK_ORDER = [
    '@zuno/shared',
    '@zuno/storage',
    '@zuno/memory',
    '@zuno/skills',
    '@zuno/sandbox',
    '@zuno/sandbox-direct-system',
    '@zuno/sandbox-local-docker',
    '@zuno/sandbox-daytona',
    '@zuno/observability',
    '@zuno/agent-loop',
    '@zuno/ai-sdk-stream',
    '@zuno/sdk',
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
  // Resolve workspace tarballs by absolute filename. pnpm's `add file:`
  // installer treats tarballs as ordinary registry packages once placed.
  const resolutions: Record<string, string> = {};
  for (const t of tarballs) {
    const abs = join(packDir, t);
    // Tarball name format: zuno-<short>-0.1.0.tgz
    const match = t.match(/^zuno-(.+?)-\d/);
    if (match === null) fail(`could not parse tarball name: ${t}`);
    const name = `@zuno/${match[1]!}`;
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

  step('boot Postgres testcontainer');
  const container = await new PostgreSqlContainer('postgres:16-alpine').start();
  const databaseUrl = container.getConnectionUri();

  try {
    step('createZuno + applyMigrations + createSession + runTurn');
    const consumerEntry = join(consumerDir, 'consumer.mjs');
    writeFileSync(
      consumerEntry,
      `
import { createZuno } from '@zuno/sdk';
import { anthropic } from '@ai-sdk/anthropic';
import { orgId, userId, newId } from '@zuno/shared';

const skipModelLeg = !process.env.ANTHROPIC_API_KEY;

const zuno = await createZuno({
  database: { connectionString: ${JSON.stringify(databaseUrl)}, runMigrations: true },
  // The model is only exercised if ANTHROPIC_API_KEY is set; we still
  // need a valid LanguageModel value to pass the type check.
  model: anthropic('claude-haiku-4.5'),
  sandbox: { kind: 'direct-system' },
});

if (typeof zuno.runTurn !== 'function') {
  console.error('FAIL: zuno.runTurn is not a function');
  process.exit(1);
}
console.log('OK: createZuno returned a ZunoClient');

if (skipModelLeg) {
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
console.log('SMOKE TEST PASSED');
`,
    );
    execSync(`node ${consumerEntry}`, { cwd: consumerDir, stdio: 'inherit' });
  } finally {
    await container.stop();
  }
}

void main().catch((e: unknown) => {
  fail(e instanceof Error ? e.stack ?? e.message : String(e));
});
