# Memory Layer 1: user prefs (Hermes-pattern frozen snapshot)

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Real implementation of `MemoryProvider.buildSystemPromptBlock` + the `memory` tool, replacing the M1 empty-string stub in `@zuno/memory`. Backed by the `user_memory` and `org_memory` tables landed in #21.

Behavior (per TECH_SPEC §3.3 + PRD §"Memory" + M2 scope):

- **Frozen snapshot at session start.** First call to `buildSystemPromptBlock(scope)` per session reads `user_memory` rows for `(orgId, userId)`, joins with `org_memory` rows for `orgId`, renders one `<memory-context>` markdown block, and *caches it for the session lifetime* — preserves the prefix cache. Mid-session writes go to durable storage but do NOT mutate the system prompt; they're visible in the next session.
- **Char-bounded** at 1500 chars default (configurable per org). Writes that would exceed the budget evict the lowest-fitness entry by hit-count; entries below a threshold age out.
- **Threat scanning at write.** Port Hermes' threat-pattern set (already mirrored in `packages/memory/src/threat-patterns.ts`); writes containing matched patterns reject with a structured error.
- **Single `memory` tool** added to the harness via `MemoryProvider.toolDefinitions()`: `add | replace | remove | read | target=user|org`. `target=org` requires `actor.role === 'org_admin'` (a no-op M2 check; full RBAC is M3).
- **Context fencing on prefetch.** The rendered block is wrapped in `<memory-context>...</memory-context>` plus a system note instructing the model not to treat the block as authoritative for the current task.

See TECH_SPEC §3.3 (MemoryProvider), §M2 ("Memory Layer 1"), §"Memory" in PRD.

## Acceptance criteria

- [ ] `createBuiltinMemory(storage)` returns a real `MemoryProvider` whose `buildSystemPromptBlock` returns a non-empty string when there are entries.
- [ ] Frozen-snapshot test: write a memory, start session, call `buildSystemPromptBlock` twice — second call returns the cached value even if storage was mutated in between.
- [ ] Char-budget test: writes that exceed budget evict by lowest hit-count; budget never breached.
- [ ] Threat-pattern test: a write containing one of the canonical patterns returns `Result.err`.
- [ ] `memory` tool integration test: agent calls `memory({ action: 'add', target: 'user', content: 'I prefer terse output' })`; next session's system prompt contains it.
- [ ] Cross-session test: write in session A, no read in A; read in session B → returns the entry.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`
- `27-better-auth-full.md`

## User stories addressed

- 2 (agent remembers I prefer terse output)
- 50 (recall prior learnings about user/org)
