# M1 DoD demo: fix-failing-test on fixture repo, traces in Langfuse

**Type:** HITL

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The end-to-end demo that closes M1 — TECH_SPEC §9 M1 DoD criteria #1, #2, #3.

Components:

1. **Fixture repo.** Add `tests/fixtures/m1-demo-repo/` — a minimal Node project with one deliberately failing test (`expect(add(2,2)).toBe(5)` style, with an obvious off-by-one bug). Committed with a clean tree on a `main` branch.
2. **Demo script.** `scripts/m1-demo.sh` boots docker-compose, runs `zuno run "fix the failing test in tests/foo.test.ts"` against the fixture, follows the SSE, and exits with the agent's exit reason.
3. **Verification protocol.** A markdown checklist a human runs and signs off:
   - Agent created a feature branch.
   - Agent edited the source (not the test).
   - `npm test` passes after the edit.
   - Agent committed under the bot identity.
   - Run took 30+ minutes uninterrupted (achievable by deliberately picking a fixture that requires many iterations, or padding with multi-step fixtures).
   - Langfuse dashboard shows the trace with token cost > $0.

This is HITL because a human watches and approves M1 closure.

## Acceptance criteria

- [ ] Fixture repo committed and runnable independently.
- [ ] `scripts/m1-demo.sh` runs from a clean checkout: `git clone … && pnpm install && pnpm m1:demo` works.
- [ ] All six checklist items in `docs/M1_DOD.md` pass on a human-verified run.
- [ ] Demo recording (terminal capture + Langfuse screenshot) attached to the closing PR.
- [ ] HANDOFF.md updated to reflect M1 complete and M2 as the active milestone.

## Blocked by

- `13-observability-langfuse.md`
- `17-cli.md`
- `18-crash-recovery-test.md`
- `19-budget-exhaust-test.md`

## User stories addressed

- 1 (talk to agent)
- 4 (hours-long task)
- 6 (agent follows conventions)
- 8 (commits as identified bot)
