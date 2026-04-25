import type { SessionId } from '@zuno/shared';
import type { AgentLoopDeps } from './deps.js';
import { Budget, type BudgetState } from './budget.js';
import { decideCompaction } from './compaction.js';
import { createBuiltinTools } from './built-in-tools.js';

export interface RunTurnInput {
  readonly sessionId: SessionId;
}

export interface RunTurnOutput {
  readonly state: 'continue' | 'waiting_on_children' | 'completed' | 'failed';
  readonly budget: BudgetState;
}

export interface AgentLoop {
  runTurn(input: RunTurnInput): Promise<RunTurnOutput>;
}

export function createAgentLoop(deps: AgentLoopDeps): AgentLoop {
  const builtins = createBuiltinTools(deps.sandbox);
  void builtins;
  void decideCompaction;

  return {
    async runTurn(_input: RunTurnInput): Promise<RunTurnOutput> {
      // TODO(loop): catch stream-level errors from callModel here. M1 policy is
      // "discard partial assistant message, retry turn from scratch" (Camp B).
      // Streaming retry with replay is tracked at issues/followups/02.
      const budget = new Budget({
        iterationsUsed: 0,
        iterationLimit: 1000,
        tokensInUsed: 0,
        tokensOutUsed: 0,
        tokenBudgetUsd: null,
        costUsdSoFar: 0,
      });
      return { state: 'failed', budget: budget.snapshot() };
    },
  };
}
