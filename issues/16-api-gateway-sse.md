# API gateway: SSE /events?after=N reconnect

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement `GET /agent/runs/:id/events?after=<seq>` as a Server-Sent Events stream in `apps/api-gateway/src/sse.ts` (already stubbed). The handler:

1. Parses optional `?after=N`.
2. Yields durable replay via `Storage.getEvents(sessionId, after)`.
3. Live-tails via `Storage.subscribeEvents(sessionId, lastSequence)`.
4. Closes on client disconnect.

See TECH_SPEC §5.3 (SSE event format), TECH_SPEC §5.2 (`GET /agent/runs/:id/events`).

## Acceptance criteria

- [ ] Response uses `text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`.
- [ ] Each event formatted exactly as `id: <sequence>\nevent: <kind>\ndata: <json>\n\n`.
- [ ] Reconnect with `?after=<lastSequence>` produces zero duplicate events and zero gaps.
- [ ] Client disconnect cleanly unsubscribes — no leaked Postgres listeners.
- [ ] Sends a comment-keepalive every ~30s to keep proxies from closing the stream.
- [ ] Integration test: open SSE, run a turn in another worker, assert events arrive in order; disconnect mid-stream; reconnect with `after`; assert the rest arrives.

## Blocked by

- `05-storage-events.md`
- `15-api-gateway-routes-worker.md`

## User stories addressed

- 5 (live progress)
