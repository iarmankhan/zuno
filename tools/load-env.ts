import { readFileSync } from 'node:fs';

/**
 * Tiny dotenv parser. Returns {} if the file is missing. Supports
 * `KEY=value`, `KEY="quoted"`, `KEY='quoted'`, comments, blank lines.
 * Multi-line values and `\n` escapes are NOT supported — keep .env entries
 * single-line.
 *
 * Used by build-time tools (run-evals, etc.) that need to surface
 * specific keys into process.env without pulling a runtime dotenv dep
 * into the production deployment.
 */
export function parseDotenv(path: string): Record<string, string> {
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

/**
 * Populate `process.env` from `path`, but only for keys that are not
 * already set in the real environment. Real env wins so CI overrides
 * keep working. Returns the keys that were applied so callers can log
 * them (without values).
 */
export function applyDotenv(path: string): readonly string[] {
  const parsed = parseDotenv(path);
  const applied: string[] = [];
  for (const [k, v] of Object.entries(parsed)) {
    const existing = process.env[k];
    if (typeof existing !== 'string' || existing.length === 0) {
      process.env[k] = v;
      applied.push(k);
    }
  }
  return applied;
}
