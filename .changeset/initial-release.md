---
"@zuno-ai/sdk": minor
"@zuno-ai/agent-loop": minor
"@zuno-ai/ai-sdk-stream": minor
"@zuno-ai/auth": minor
"@zuno-ai/chat-bot-glue": minor
"@zuno-ai/memory": minor
"@zuno-ai/observability": minor
"@zuno-ai/sandbox": minor
"@zuno-ai/sandbox-daytona": minor
"@zuno-ai/sandbox-direct-system": minor
"@zuno-ai/sandbox-local-docker": minor
"@zuno-ai/shared": minor
"@zuno-ai/skills": minor
"@zuno-ai/storage": minor
---

Initial public release of Zuno as an embeddable SDK.

- `@zuno-ai/sdk` — high-level facade. `createZuno(config)` returns a `ZunoClient` with `runTurn`, `streamChatTurn`, `subscribeEvents`, `createSession`. Sub-path exports for power users.
- `@zuno-ai/ai-sdk-stream` — pure translator from Zuno `AgentEvent`s to AI SDK v6 UIMessage Stream Protocol chunks. Lifted out of the api-gateway so embedded callers can pipe their own event streams without taking an HTTP dep.
- `@zuno-ai/storage`, `@zuno-ai/agent-loop`, `@zuno-ai/sandbox-*`, `@zuno-ai/memory`, `@zuno-ai/skills` — published as standalone packages so power users can wire their own composition.
- `ai`, `drizzle-orm`, `pg` are peer-deps so consumers always end up on a single copy.

All Zuno tables live in a configurable Postgres schema (default `'zuno'`). Two Zuno installs can share one Postgres database by picking different schema names; each install version-bumps independently via its own `__drizzle_migrations` tracking table.
