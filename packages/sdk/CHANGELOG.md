# @zuno-ai/sdk

## 0.2.0

### Minor Changes

- 534cce1: Initial public release of Zuno as an embeddable SDK.
  - `@zuno-ai/sdk` — high-level facade. `createZuno(config)` returns a `ZunoClient` with `runTurn`, `streamChatTurn`, `subscribeEvents`, `createSession`. Sub-path exports for power users.
  - `@zuno-ai/ai-sdk-stream` — pure translator from Zuno `AgentEvent`s to AI SDK v6 UIMessage Stream Protocol chunks. Lifted out of the api-gateway so embedded callers can pipe their own event streams without taking an HTTP dep.
  - `@zuno-ai/storage`, `@zuno-ai/agent-loop`, `@zuno-ai/sandbox-*`, `@zuno-ai/memory`, `@zuno-ai/skills` — published as standalone packages so power users can wire their own composition.
  - `ai`, `drizzle-orm`, `pg` are peer-deps so consumers always end up on a single copy.

  All Zuno tables live in a configurable Postgres schema (default `'zuno'`). Two Zuno installs can share one Postgres database by picking different schema names; each install version-bumps independently via its own `__drizzle_migrations` tracking table.

### Patch Changes

- Updated dependencies [534cce1]
  - @zuno-ai/agent-loop@0.2.0
  - @zuno-ai/ai-sdk-stream@0.2.0
  - @zuno-ai/memory@0.2.0
  - @zuno-ai/sandbox@0.2.0
  - @zuno-ai/sandbox-daytona@0.2.0
  - @zuno-ai/sandbox-direct-system@0.2.0
  - @zuno-ai/sandbox-local-docker@0.2.0
  - @zuno-ai/shared@0.2.0
  - @zuno-ai/skills@0.2.0
  - @zuno-ai/storage@0.2.0
