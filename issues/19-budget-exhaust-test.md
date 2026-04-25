# Budget exhaust integration test: deliberate runaway → grace + failed

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Integration test for M1 DoD criterion #5: a deliberately non-terminating session should exhaust its iteration budget cleanly, run exactly one grace turn, then emit `agent.run.failed { reason: 'budget_exhausted', retryEligible: false }`.

Test setup:

1. Cassetted model that always responds with another tool call (no terminal assistant message).
2. `POST /agent/runs` with `iterationBudget: 3`.
3. Wait for the session to reach a terminal state.
4. Assert exactly 4 model calls happened (3 + grace).
5. Assert the final event is `agent.run.failed` with the expected reason.

Lives under `tests/integration/budget-exhaust.test.ts`.

See TECH_SPEC §"Failure handling" (runaway), PRD DoD #5 in §9 M1.

## Acceptance criteria

- [ ] Test runs against the real api-gateway + worker + Postgres stack.
- [ ] Asserts call count, terminal event kind, terminal event reason.
- [ ] Same test parameterised for cost budget exhaustion (set `tokenBudgetUsd` very low).
- [ ] Documented in `docs/M1_DOD.md` as the verification for DoD #5.

## Blocked by

- `14-compaction-budget-grace.md`
- `15-api-gateway-routes-worker.md`

## User stories addressed

- 33 (budget guards on non-human runs — partial; full enforcement is M2)
