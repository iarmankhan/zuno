# SDK consumer smoke test

Tiny standalone script that proves `@zuno-ai/sdk` boots end-to-end against a fresh Postgres + a real model. Treats the SDK exactly like a downstream installer would — `pnpm pack` → install tarballs in a scratch dir → `createZuno + runTurn`.

## What it does

1. Starts a Postgres testcontainer.
2. Uses `pnpm pack` on `packages/sdk` to produce a tarball, mimicking what consumers `pnpm add` after publish.
3. Installs the tarball + its peer-dep set (`ai`, `pg`, `drizzle-orm`, plus a model provider) into a fresh `node_modules` directory.
4. Imports `createZuno`, runs `applyMigrations`, creates a session, fires `runTurn` against a non-trivial prompt, and asserts the turn completes.

## Run

Requires Docker (testcontainer) + a real `ANTHROPIC_API_KEY` (or other configured provider).

```bash
ANTHROPIC_API_KEY=sk-ant-... pnpm tsx tools/smoke-sdk-consumer/run.ts
```

Exits 0 on success, non-zero on the first failed assertion. Output is human-readable; the assertions cover:

- `createZuno` returns without error
- `applyMigrations` populates the Zuno tables
- `createSession` returns a session row
- `runTurn` reaches a non-failed terminal outcome
- The session's messages include both the user prompt and an assistant response

## Why it lives here

This is a host-side acceptance test — it consumes Zuno from outside the workspace, so it can't live in `tests/e2e/` (which runs as a workspace package). It's a one-shot script, not part of the regular `pnpm test` suite. Treat it as a release-gate manual check.
