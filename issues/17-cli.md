# CLI: zuno run / follow / runs list

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Replace the argv stub in `apps/cli/src/index.ts` with three real commands that talk to a running api-gateway.

- `zuno run "<task>" [--repo <repoId>] [--budget <int>]` — POSTs to `/agent/runs`, then immediately follows the SSE stream printing events as they arrive.
- `zuno follow <session-id>` — opens SSE on `/agent/runs/:id/events` (resuming via stored `after` if available locally), prints events.
- `zuno runs list [--limit N]` — GETs `/agent/runs`, prints a table.

Use the same Zod schemas as the api-gateway for response validation.

See TECH_SPEC §9 M1 scope.

## Acceptance criteria

- [ ] `zuno run "<task>"` prints session id, then streams events with sensible formatting (one line per event, with a colour or prefix per kind).
- [ ] `Ctrl-C` while following sends `POST /agent/runs/:id/cancel`, then exits.
- [ ] `zuno follow <id>` resumes mid-run; `--after N` overrides the stored sequence.
- [ ] `zuno runs list` shows id, started_at, state, last event in a fixed-width table.
- [ ] Auth: reads `ZUNO_API_KEY` env or `~/.zuno/credentials` for the bearer token.
- [ ] Integration test: spin up api-gateway in a child process, run `zuno run "noop"` against a stub model, assert it prints the expected sequence.

## Blocked by

- `15-api-gateway-routes-worker.md`
- `16-api-gateway-sse.md`

## User stories addressed

- 1 (talk to agent — CLI surface)
