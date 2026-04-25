export const COMPACTION_THRESHOLD = 0.75;

export interface CompactionDecision {
  readonly compact: boolean;
  readonly currentTokens: number;
  readonly maxTokens: number;
}

export function decideCompaction(currentTokens: number, maxTokens: number): CompactionDecision {
  return {
    compact: currentTokens / maxTokens >= COMPACTION_THRESHOLD,
    currentTokens,
    maxTokens,
  };
}
