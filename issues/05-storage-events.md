# Storage: events append + replay + LISTEN/NOTIFY subscribe

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the events portion of the `Storage` interface. Append-only `events` table indexed by `(session_id, sequence)` with monotonic per-session sequence. `subscribeEvents` uses Postgres `LISTEN/NOTIFY` for real-time delivery, with polling fallback if `NOTIFY` is unavailable.

In-scope methods: `appendEvent`, `getEvents`, `subscribeEvents`. Reconnect semantics: `subscribeEvents(sessionId, after)` first replays events with `sequence > after`, then live-tails.

See TECH_SPEC §3.1, §4.3 (events DDL), §6 (event taxonomy already in `@zuno/shared`).

## Acceptance criteria

- [ ] Migration adds the `events` table per TECH_SPEC §4.3.
- [ ] `appendEvent` assigns a per-session monotonic `sequence` (use a row-level lock or per-session counter — pick one and document).
- [ ] `getEvents(sessionId, after?)` returns events strictly greater than `after`, ordered by sequence.
- [ ] `subscribeEvents(sessionId, after)` is an `AsyncIterable<EventRow>` that yields durable replay first, then live events; closing the iterator unsubscribes.
- [ ] Concurrent appends from multiple workers produce a strictly monotonic sequence (no gaps, no duplicates).
- [ ] Reconnect with `after = N` after disconnect produces zero duplicate events and no missed events between durable rows and live events.
- [ ] Tests: integration test with two writers + one subscriber asserts ordering invariant.

## Blocked by

- `01-storage-sessions-messages.md`

## User stories addressed

- 5 (live progress)
- 48 (durable across crash)
