---
"@zuno/sdk": minor
"@zuno/agent-loop": minor
"@zuno/ai-sdk-stream": minor
"@zuno/auth": minor
"@zuno/chat-bot-glue": minor
"@zuno/memory": minor
"@zuno/observability": minor
"@zuno/sandbox": minor
"@zuno/sandbox-daytona": minor
"@zuno/sandbox-direct-system": minor
"@zuno/sandbox-local-docker": minor
"@zuno/shared": minor
"@zuno/skills": minor
"@zuno/storage": minor
---

Initial public release of Zuno as an embeddable SDK.

- `@zuno/sdk` — high-level facade. `createZuno(config)` returns a `ZunoClient` with `runTurn`, `streamChatTurn`, `subscribeEvents`, `createSession`. Sub-path exports for power users.
- `@zuno/ai-sdk-stream` — pure translator from Zuno `AgentEvent`s to AI SDK v6 UIMessage Stream Protocol chunks. Lifted out of the api-gateway so embedded callers can pipe their own event streams without taking an HTTP dep.
- `@zuno/storage`, `@zuno/agent-loop`, `@zuno/sandbox-*`, `@zuno/memory`, `@zuno/skills` — published as standalone packages so power users can wire their own composition.
- `ai`, `drizzle-orm`, `pg` are peer-deps so consumers always end up on a single copy.

All Zuno tables live in a configurable Postgres schema (default `'zuno'`). Two Zuno installs can share one Postgres database by picking different schema names; each install version-bumps independently via its own `__drizzle_migrations` tracking table.
