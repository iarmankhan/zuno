# Storage: tasks + heartbeat + reaper

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the `tasks` table operations and the heartbeat/reaper machinery on `Storage`. Tasks are durable rows representing sub-agent dispatches (the table is created in M1 even though `delegate_task` lands in M2 — having the table available avoids a M2 migration). Heartbeat + reaper is M1-load-bearing for crash recovery.

In-scope methods: `createTask`, `getTask`, `listChildTasks`, `updateTaskStatus`, `setHeartbeat`, `reapStaleSessions`.

See TECH_SPEC §3.1, §4.3 (tasks DDL), §"Worker mode" (container worker + heartbeat).

## Acceptance criteria

- [ ] Migration adds the `tasks` table.
- [ ] `setHeartbeat(sessionId, at)` updates `agent_sessions.heartbeat_at`.
- [ ] `reapStaleSessions(thresholdMs)` returns the IDs of sessions whose `heartbeat_at` is older than `now() - thresholdMs` AND are in a non-terminal state, atomically marking them for re-pickup (e.g. clearing heartbeat to NULL, or transitioning state).
- [ ] Two concurrent reapers cannot both claim the same stale session (use `FOR UPDATE SKIP LOCKED` or equivalent).
- [ ] Tests: integration test simulates a stale heartbeat and asserts reaper picks up exactly once across N concurrent calls.

## Blocked by

- `01-storage-sessions-messages.md`

## User stories addressed

- 4 (hours-long tasks)
- 48 (resume after worker crash)
