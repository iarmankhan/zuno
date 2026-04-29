import { z } from 'zod';
import type { DeterministicScore } from './types.js';

const ScorerOutputSchema = z.object({
  pass: z.boolean(),
  score: z.number(),
  notes: z.string(),
});

/**
 * Parse a scorer's stdout. The contract: the scorer prints one or more
 * lines, the LAST line that parses as a JSON object with the right shape
 * is the result. The wrapper script always exits 0; the `pass` field is
 * the source of truth.
 *
 * Robust to leading text — task `score.sh` files may emit progress lines
 * before the final JSON.
 */
export function parseScorerOutput(stdout: string): DeterministicScore {
  const lines = stdout.split('\n').filter((l) => l.trim().length > 0);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (typeof line !== 'string') continue;
    if (!line.startsWith('{')) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const parsed = ScorerOutputSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data;
    }
  }
  return {
    pass: false,
    score: 0,
    notes: `unparseable scorer output: ${stdout.slice(0, 200)}`,
  };
}
