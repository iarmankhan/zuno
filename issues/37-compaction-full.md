# Compaction: full implementation (auto + session split)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The M1 #09 ticket landed `compactIfNeeded` + `splitSession` + the `TurnOutcome.split` variant, but the M1 demo flagged two real gaps that M2 closes:

1. **Token estimator → real tokenizer.** The M1 heuristic (~4 chars/token) misfires on token-dense content (code blocks, JSON). Land a per-provider tokenizer adapter — `gpt-tokenizer` (Anthropic-compatible BPE approximation) for Anthropic + OpenAI; Vertex provides a server-side count-tokens endpoint we can call. Fall back to the heuristic only when no tokenizer is available.
2. **Worker pickup of split children.** M1's `TurnOutcome.split` flips the parent to `completed` and creates a child session in `running`. The api-gateway worker drops `split` outcomes the same way as `done`; the child is picked up because `splitSession` flips it to `running` immediately. M2 strengthens this by emitting a new `agent.run.split` event so observability/UI can render the parent→child link, and adds a child→parent link visible in the runs-list dashboard.

Plus per TECH_SPEC §M2 "Compaction full implementation: auto-compact at 75% threshold + session split via `parent_session_id` chains at hard limits":

- Validate the threshold against real provider context windows (200k for Claude Sonnet, 1M for Gemini, 128k for OpenAI gpt-4o, etc.). The threshold should be per-model.
- Long-running soak test: a fixture session that does 200 turns of file edits, asserts compaction fires multiple times AND a split happens at least once, and the child session's first message contains the parent summary.

See TECH_SPEC §M2 ("Compaction full"), PRD §"Agent loop" (compaction at 75%, split with `parent_session_id`).

## Acceptance criteria

- [ ] Per-model `contextWindowTokens` source: a small registry in `@zuno/agent-loop/src/model.ts` keyed by model id (read from a constant or the `LanguageModelV1.modelId` field).
- [ ] Real tokenizer wired for Anthropic (gpt-tokenizer or `@anthropic-ai/tokenizer` if available) + OpenAI; Vertex falls back to heuristic until count-tokens API is wired.
- [ ] New `agent.run.split` event fires when `compactIfNeeded` returns `split_required` and `splitSession` succeeds; payload `{ parentSessionId, childSessionId, summary }`.
- [ ] Web dashboard (#34) renders the parent→child link in `/runs/:id` and the runs list shows split children with a "fork" badge.
- [ ] Soak test in `tests/e2e` (gated by `RUN_REAL_E2E=1`): 200-turn fixture against a stub model that returns increasingly large context; assert at least 2 compactions + 1 split fire; assert no message data is lost (storage `getMessages` returns the full chain across parent + child).
- [ ] Heuristic fallback path still works when running against an unknown-model id.

## Blocked by

- `34-web-dashboard-pages.md`
- `38-provider-anthropic-vertex.md`
- `39-provider-gemini-vertex.md`
- `40-provider-openai.md`

## User stories addressed

- 4 (hours-long tasks)
- 49 (compaction doesn't lose context)
