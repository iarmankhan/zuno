import { describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from 'neverthrow';
import { sessionId as brandSessionId } from '@zuno-ai/shared';
import type { AgentLoop, RunTurnInput, RunTurnOutput, TurnError, TurnOutcome } from './loop.js';
import { runToTerminal } from './run.js';

const SID = brandSessionId('00000000-0000-7000-8000-000000000001');

function makeLoop(outcomes: readonly TurnOutcome[]): AgentLoop {
  let i = 0;
  return {
    async runTurn(_input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>> {
      const next = outcomes[i];
      i += 1;
      if (next === undefined) {
        throw new Error(`runTurn called more times than scripted (${String(i)})`);
      }
      return ok({
        outcome: next,
        budget: {
          iterationsUsed: i,
          iterationLimit: 100,
          tokensInUsed: 0,
          tokensOutUsed: 0,
          tokenBudgetUsd: null,
          costUsdSoFar: 0,
        },
      });
    },
  };
}

describe('runToTerminal', () => {
  it('returns the first terminal outcome and the iteration count', async () => {
    const loop = makeLoop([{ kind: 'continue' }, { kind: 'continue' }, { kind: 'done' }]);
    const r = await runToTerminal(loop, SID);
    expect(r.isOk()).toBe(true);
    if (r.isOk()) {
      expect(r.value.outcome.kind).toBe('done');
      expect(r.value.iterations).toBe(3);
    }
  });

  it('surfaces failed outcomes terminally', async () => {
    const loop = makeLoop([{ kind: 'continue' }, { kind: 'failed', reason: 'budget_exhausted' }]);
    const r = await runToTerminal(loop, SID);
    expect(r.isOk()).toBe(true);
    if (r.isOk()) {
      expect(r.value.outcome.kind).toBe('failed');
      if (r.value.outcome.kind === 'failed') {
        expect(r.value.outcome.reason).toBe('budget_exhausted');
      }
      expect(r.value.iterations).toBe(2);
    }
  });

  it('surfaces split / waiting as terminal for embedded callers', async () => {
    const loop = makeLoop([
      { kind: 'split', newSessionId: brandSessionId('00000000-0000-7000-8000-00000000002a') },
    ]);
    const r = await runToTerminal(loop, SID);
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value.outcome.kind).toBe('split');
  });

  it('returns deadline_exceeded once wall clock passes deadlineAtMs', async () => {
    const loop = makeLoop([]);
    const r = await runToTerminal(loop, SID, { deadlineAtMs: Date.now() - 1 });
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('deadline_exceeded');
  });

  it('propagates TurnError from runTurn unchanged', async () => {
    const loop: AgentLoop = {
      async runTurn(): Promise<Result<RunTurnOutput, TurnError>> {
        return err({ kind: 'session_not_found', sessionId: SID });
      },
    };
    const r = await runToTerminal(loop, SID);
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('session_not_found');
  });

  it('invokes onTurn after every successful turn', async () => {
    const loop = makeLoop([{ kind: 'continue' }, { kind: 'done' }]);
    const onTurn = vi.fn();
    const r = await runToTerminal(loop, SID, { onTurn });
    expect(r.isOk()).toBe(true);
    expect(onTurn).toHaveBeenCalledTimes(2);
  });
});
