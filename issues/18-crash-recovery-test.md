# Crash recovery integration test: kill worker mid-run, reaper resumes

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A repo-level integration test that exercises the M1 DoD criterion #4: worker crash → reaper picks up → agent resumes from `session_id` → task completes.

Test orchestration:

1. Start docker-compose: Postgres + Langfuse.
2. Start api-gateway worker process A.
3. Start a session that runs N turns of fixture work.
4. After 2 turns complete (verified via `GET /agent/runs/:id`), `kill -9` worker A.
5. Start worker process B.
6. Wait for reaper to detect stale heartbeat; assert worker B picks the session up.
7. Assert session reaches `completed` state and no messages were lost or duplicated.

Lives under `tests/integration/crash-recovery.test.ts` (or wherever the integration harness lands).

See TECH_SPEC §"Failure handling", PRD DoD #4 in §9 M1.

## Acceptance criteria

- [ ] Test passes deterministically in CI (no flakes over 50 runs).
- [ ] Asserts: no duplicate `messages` rows, monotonic `events.sequence` preserved across the worker swap, final session state `completed`.
- [ ] Reaper threshold is configurable via env so the test can use a short threshold (e.g., 2s).
- [ ] Documented in `docs/M1_DOD.md` as the verification for DoD #4.

## Blocked by

- `06-storage-tasks-heartbeat-reaper.md`
- `15-api-gateway-routes-worker.md`

## User stories addressed

- 4 (hours-long tasks)
- 48 (durable across crash)
