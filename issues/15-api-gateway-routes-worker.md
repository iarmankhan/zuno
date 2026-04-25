# API gateway: REST endpoints + container worker poll loop

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Wire `apps/api-gateway` into a runnable Hono service plus an in-process container worker. Endpoints (M1 subset of TECH_SPEC §5):

- `POST /agent/runs` — Zod-validated body, returns `{sessionId, runUrl, eventsUrl}`.
- `GET /agent/runs/:id` — snapshot of session + messages + child tasks.
- `GET /agent/runs` — list runs (own only in M1; org-admin scoping is M2).
- `POST /agent/runs/:id/messages` — inject follow-up.
- `POST /agent/runs/:id/cancel` — request cancellation (sets state to `failed` on next checkpoint).
- `POST /internal/cron/tick` — service-account-only (uses ticket 11's verifier).
- `GET /health` — already present.

Container worker: long-running loop in `apps/api-gateway/src/worker.ts` that picks up sessions in `pending` or `waiting_on_children` (with children all terminal) state, sets heartbeat, calls `runTurn`, repeats. Concurrency configurable via env.

See TECH_SPEC §5 (API contract), §7.1 (deployment topology — container worker mode).

## Acceptance criteria

- [ ] All listed endpoints implemented with Zod validation and Problem Details (RFC 9457) error format.
- [ ] `POST /agent/runs` creates a session row, enqueues for worker pickup, returns immediately (<500ms p99 in test conditions).
- [ ] Worker polls `tasks` + `agent_sessions` at a configurable interval; respects `WORKER_CONCURRENCY` (default 4).
- [ ] Worker calls `Storage.setHeartbeat` every N seconds while a turn is in flight.
- [ ] Worker shutdown (SIGTERM) finishes the in-flight turn then exits cleanly.
- [ ] Integration test: HTTP create run; worker picks up; one turn runs; `GET /agent/runs/:id` shows the messages.
- [ ] Auth wired: requests to non-`/internal` endpoints use ticket 11's `authenticate`; `/internal/cron/tick` uses `verifyInternalToken`.

## Blocked by

- `11-auth-m1-stub.md`
- `12-agent-loop-one-turn.md`

## User stories addressed

- 1 (talk to agent)
- 4 (hours-long task)
- 11 (agent works in private repos)
