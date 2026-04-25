# Agent loop: compaction trigger + budget grace turn

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Two pieces of in-loop logic that protect long runs:

1. **Compaction trigger** (no full splitter yet — that's M2). Before each turn, count tokens; if `currentTokens / maxTokens >= 0.75`, summarise older messages in a single LLM call and replace them with a single "earlier in this session..." synthetic message. Implementation in `packages/agent-loop/src/compaction.ts` (already has the threshold detector stub).
2. **Iteration + token budget grace turn.** When `Budget.iterationsExhausted()` or `Budget.costExhausted()` returns true, run exactly one more turn whose system prompt instructs the model to wrap up; after that turn, emit `agent.run.failed { reason: 'budget_exhausted', retryEligible: false }`.

See TECH_SPEC §"Agent loop" (compaction), §"Failure handling" (runaway).

## Acceptance criteria

- [ ] `decideCompaction(currentTokens, maxTokens)` already exists; ticket adds `compactMessages(messages, model)` that calls the model once for a summary and returns the rewritten message list.
- [ ] Compaction is triggered automatically before any turn that would push over 75%.
- [ ] If compaction can't bring context below threshold, the loop emits a `agent.run.warning` event and continues (split-into-child-session is M2).
- [ ] On iteration budget exhaust, exactly one grace turn runs with a wrap-up system prompt; then `agent.run.failed`.
- [ ] On cost budget exhaust, same behaviour.
- [ ] Property test: feed synthetic histories of varying lengths, assert compaction fires at the right point and never loses the system prompt or the most recent N=20 turns.
- [ ] Integration test: set `iterationBudget: 3` on a session, run a non-terminating fixture, assert exactly 4 LLM calls and a `failed` event.

## Blocked by

- `12-agent-loop-one-turn.md`

## User stories addressed

- 4 (hours-long tasks)
- 49 (compaction doesn't lose context)
