import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Vitest doesn't auto-load .env. The Daytona conformance suite is gated by
// `RUN_REAL_VENDOR=1` + `DAYTONA_API_KEY` (see src/index.test.ts); load
// both from the workspace-root .env so `pnpm test:vendors` picks them up
// without the operator having to manually `export DAYTONA_API_KEY=...`.
//
// Only the keys this package actually consumes are surfaced; unrelated
// .env entries (DB URLs, model API keys, …) MUST NOT leak into a vendor
// test's process.env.
const ENV_KEYS = ['RUN_REAL_VENDOR', 'DAYTONA_API_KEY', 'DAYTONA_API_URL'] as const;
const dotenv = parseDotenv(resolve(__dirname, '../../.env'));
const env: Record<string, string> = {};
for (const k of ENV_KEYS) {
  // Real env wins over .env so CI overrides + `RUN_REAL_VENDOR=1 pnpm …`
  // continue to work as expected.
  const fromShell = process.env[k];
  if (typeof fromShell === 'string' && fromShell.length > 0) env[k] = fromShell;
  else if (typeof dotenv[k] === 'string') env[k] = dotenv[k];
}

export default defineConfig({
  test: {
    env,
    include: ['src/**/*.test.ts'],
    // Real Daytona API calls are slow on cold-provision; give the conformance
    // suite headroom but still fail the test if a single op hangs.
    testTimeout: 240_000,
    hookTimeout: 300_000,
  },
});

/** Tiny dotenv parser. Returns {} if the file is missing. Supports
 * `KEY=value`, `KEY="quoted"`, `KEY='quoted'`, comments, blank lines.
 * Multi-line values and `\n` escapes are NOT supported — keep .env entries
 * single-line for vendor-test purposes. */
function parseDotenv(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key.length > 0) out[key] = value;
  }
  return out;
}
