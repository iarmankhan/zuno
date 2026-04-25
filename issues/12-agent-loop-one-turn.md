# Agent loop: one-turn run

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement `runTurn` in `packages/agent-loop/src/loop.ts` (currently a stub). One turn:

1. Load session + recent messages from `Storage`.
2. Build the prompt: system prompt + memory block (empty stub in M1) + recent messages.
3. Render available tools: built-in tools + `MemoryProvider.toolDefinitions()` (empty in M1).
4. Call `callModel(...)` (per ticket 04).
5. For each tool call from the model, dispatch via tool registry, persist tool message, emit `agent.tool.called` + `agent.tool.completed` events.
6. Persist the assistant message; emit `agent.message.completed`.
7. Update session state (`running`, `completed`, or stash for next turn).

LOC budget: `loop.ts` ≤ 500 LOC; `packages/agent-loop/src` ≤ 2000. CI gate already in place.

See TECH_SPEC §"Agent loop" in §"Implementation Decisions", §3 (deps).

## Acceptance criteria

- [ ] `runTurn({ sessionId })` returns `{ state, budget }` with state in `'continue' | 'waiting_on_children' | 'completed' | 'failed'`.
- [ ] Iteration budget incremented by 1 per call; exhaustion handled in ticket 14.
- [ ] Tool errors returned to model verbatim (per TECH_SPEC §"Failure handling"); model API errors classified and (where retryable) retried via `retryWithBackoff`.
- [ ] Events emitted in order: `agent.turn.started` → tool calls → `agent.message.completed` → `agent.run.cost_update`.
- [ ] Integration test: with stub `Sandbox` + real Postgres + cassetted model, run one turn that calls `read` then returns; verify durable rows in `messages` and `events`.
- [ ] LOC budget enforced: `pnpm loc-budget` stays green.

## Blocked by

- `01-storage-sessions-messages.md`
- `04-model-provider-ai-sdk.md`
- `05-storage-events.md`
- `08-built-in-tools.md`

## User stories addressed

- 1 (talk to agent)
- 45 (real work)
- 50 (recall what's persisted in messages)
