# Storage: workspaces + working copies + memory tables

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the M1-stubbed `Storage` methods covering the workspace/working-copy lifecycle and the memory tables. Schema (`workspaces`, `working_copies`, `org_memory`, `user_memory`, `memory_drafts`) is already drafted in `packages/storage/src/impl/schema.ts`; this ticket lands the migrations and the Postgres impl.

In-scope methods:
- `upsertWorkspace`, `getWorkspace`
- `createWorkingCopy`, `destroyWorkingCopy`
- `listOrgMemory`, `listUserMemory`, `appendMemory`, `removeMemory`
- `appendMemoryDraft`, `listMemoryDrafts`, `promoteMemoryDraft`

Each gets a Zod-validated row mapper in `mappers.ts`; cascading deletes mirror the FK shape (delete a workspace → working copies cascade; delete a session referenced by a working copy → working copy soft-marked `destroyed`).

See TECH_SPEC §3.1 (Storage interface), §4.3 (platform tables — `workspaces`, `working_copies`, `org_memory`, `user_memory`, `memory_drafts`), §0 (branded IDs, Result, snake_case ↔ camelCase boundary).

## Acceptance criteria

- [ ] `pnpm --filter @zuno/storage db:generate` produces a migration covering the five new tables.
- [ ] `pnpm --filter @zuno/storage db:migrate` applies cleanly against the docker-compose Postgres.
- [ ] All 11 in-scope methods are implemented in `packages/storage/src/impl/postgres.ts`; calling out-of-scope methods still throws `not yet implemented` (M3+ surface).
- [ ] Conformance specs in `packages/storage/src/conformance/workspaces-memory.ts` cover: workspace upsert idempotency, working-copy lifecycle (create → destroy), memory append/list/remove roundtrip, draft append → promote → reflected in `listOrgMemory`, char-budget invariant on memory entries.
- [ ] Wired into `runStorageConformance` index. Total storage conformance suite reaches ≥45 specs.
- [ ] Cascading delete: deleting a session deletes its working copies AND its memory drafts.

## Blocked by

None — can start immediately.

## User stories addressed

- 23 (org admin defines always-loaded org rules)
- 44 (codebase memory compounds over time)
- 48 (durable artifacts survive worker crashes)
