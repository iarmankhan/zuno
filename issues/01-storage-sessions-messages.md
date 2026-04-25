# Storage: sessions + messages (Postgres + drizzle migrations)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the `Storage` interface methods covering `agent_sessions` and `messages`, plus generated drizzle-kit migrations. Schema lives in `packages/storage/src/impl/schema.ts` (already drafted); migration files land in `packages/storage/migrations/`. The Postgres implementation in `packages/storage/src/impl/postgres.ts` replaces the current stub.

In-scope methods: `createSession`, `getSession`, `listSessionsForUser`, `updateSessionState`, `appendMessage`, `getMessages`, `transaction`. Discriminated `SessionState` is persisted as JSONB and parsed via Zod on read; raw row → domain mapping lives in `mappers.ts`.

See TECH_SPEC §3.1 (`Storage` interface), §4.2–4.3 (schema), §0 (conventions: branded IDs, Result, snake_case ↔ camelCase boundary).

## Acceptance criteria

- [ ] `pnpm --filter @zuno/storage db:generate` produces a migration file under `migrations/` for the agent_sessions + messages tables.
- [ ] `pnpm --filter @zuno/storage db:migrate` applies cleanly against the docker-compose Postgres.
- [ ] `createPostgresStorage({ connectionString })` returns a working `Storage` for the in-scope methods; calling out-of-scope methods throws `not yet implemented`.
- [ ] DB rows are validated by Zod on read; schema mismatch throws (programmer error).
- [ ] Conformance tests for the in-scope methods exist in `packages/storage/src/conformance/sessions-messages.ts` and pass against a real Postgres (testcontainers).
- [ ] `transaction(fn)` rolls back on `Result.err`; commits on `Result.ok`.

## Blocked by

None — can start immediately.

## User stories addressed

- 48 (durable artifacts survive worker crashes)
