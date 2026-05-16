# `@zuno-ai/sdk`

Embed [Zuno](https://github.com/iarmankhan/zuno) — a typed AI agent harness with sandboxed tool execution, durable storage, and AI SDK v6 native streaming — directly into your Node app. No service deployment required.

The SDK is the canonical entry point. `createZuno(config)` wires up storage, sandbox, memory, skills, and the agent loop into a single small-surface `ZunoClient`. Power users can drop down to the sub-path exports for fine-grained control.

---

## Install

```bash
pnpm add @zuno-ai/sdk ai drizzle-orm pg
```

`ai`, `drizzle-orm`, and `pg` are peer-dependencies (so consumers stay on a single copy). Pick a model provider that matches your stack:

```bash
# Vercel AI Gateway (recommended — failover, cost tracking, OIDC):
# `gateway()` ships with `ai`, no extra install needed.

# Direct Anthropic:
pnpm add @ai-sdk/anthropic

# Direct OpenAI:
pnpm add @ai-sdk/openai

# Anthropic via Google Vertex:
pnpm add @ai-sdk/google-vertex
```

## Quick start

```ts
import { createZuno } from "@zuno-ai/sdk";
import { anthropic } from "@ai-sdk/anthropic";

const zuno = await createZuno({
  database: {
    connectionString: process.env.DATABASE_URL!,
    runMigrations: true, // creates Zuno tables on first start
  },
  model: anthropic("claude-sonnet-4.6"),
  sandbox: { kind: "direct-system" }, // sandbox tool exec to process.cwd()
});

// 1. Create a session.
const session = await zuno.createSession({
  orgId: someOrgId,
  actor: { kind: "user", userId: someUserId },
});
if (!session.isOk()) throw session.error;

// 2. Append the user message and run a turn.
await zuno.storage.appendMessage({
  sessionId: session.value.id,
  role: "user",
  parts: [{ type: "text", text: "Read README.md and summarize it." }],
});
const result = await zuno.runTurn({ sessionId: session.value.id });

// 3. Stream events for the live UI.
const stream = zuno.streamChatTurn({ sessionId: session.value.id });
// `stream` is a ReadableStream<UIMessageChunk> — pipe straight into
// `useChat` from `@ai-sdk/react` or `readUIMessageStream` from `ai`.
```

## Config

| Field | Required | Default | Notes |
|---|---|---|---|
| `database.connectionString` | yes | — | Postgres URL |
| `database.schema` | no | `'zuno'` | Postgres schema housing all Zuno tables. Pick a unique name (e.g. `'zuno_app2'`) when multiple Zuno installs share one Postgres |
| `database.runMigrations` | no | `false` | runs `applyMigrations` on startup |
| `database.poolSize` | no | `10` | pg pool max |
| `database.secretEncryptionKey` | no | — | hex AES-256-GCM key for `org_secrets` |
| `model` | yes | — | resolved AI SDK v6 `LanguageModel` |
| `sandbox` | no | `{ kind: 'direct-system' }` | one of `direct-system` / `local-docker` / `daytona` |
| `skills` | no | `{ kind: 'noop' }` | `filesystem` walks an org/user/repo skill tree |
| `memory` | no | `{ kind: 'builtin' }` | storage-backed memory provider |
| `systemPrompt` | no | bundled | task-specific override |
| `extraTools` | no | `[]` | additional tools after the built-in + memory union |
| `builtinAllowList` | no | all | restrict registered built-ins by name |

## Power-user subpath exports

When `createZuno()` is too high-level, drop down to the underlying packages via subpath:

```ts
import { createAgentLoop }     from "@zuno-ai/sdk/agent-loop";
import { createPostgresStorage } from "@zuno-ai/sdk/storage";
import { directSystem, localDocker, daytona } from "@zuno-ai/sdk/sandbox";
import { createFsSkillRepository } from "@zuno-ai/sdk/skills";
import { createBuiltinMemory } from "@zuno-ai/sdk/memory";
import { translateEvent, eventsToChunks } from "@zuno-ai/sdk/stream";
```

Each subpath re-exports its underlying package; this lets a consumer take a single dep on `@zuno-ai/sdk` and avoid the workspace fan-out.

## AI SDK v6 streaming

`streamChatTurn(...)` returns a `ReadableStream<UIMessageChunk>` that's already in v6's UIMessage Stream Protocol shape. Drop it into a Next.js route handler:

```ts
// app/api/chat/route.ts
import { createZuno, type ZunoClient } from "@zuno-ai/sdk";

let zuno: ZunoClient;
async function getZuno() {
  zuno ??= await createZuno({ /* … */ });
  return zuno;
}

export async function POST(req: Request) {
  const { messages, sessionId } = await req.json();
  const z = await getZuno();
  // ... append the latest user message, kick off the agent ...
  const stream = z.streamChatTurn({ sessionId });
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream",
      "x-vercel-ai-ui-message-stream": "v1",
      "cache-control": "no-cache",
    },
  });
}
```

The browser side uses v6's `DefaultChatTransport`:

```tsx
"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";

export function Chat() {
  const { messages, sendMessage } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  // ...
}
```

No custom transport class — just point `DefaultChatTransport` at your route.

## Database migrations

The drizzle-kit migrations ship inside `@zuno-ai/storage`'s `migrations/` folder and are applied via:

```ts
import { applyMigrations } from "@zuno-ai/sdk/storage";

await applyMigrations({ connectionString: process.env.DATABASE_URL! });
```

Pass `database.runMigrations: true` to `createZuno` to do this automatically on startup. Idempotent — safe to call repeatedly.

### Multi-tenant: one Postgres, many Zunos

All Zuno tables live in a configurable Postgres schema (default `'zuno'`). Two Zuno installs against the same database stay fully isolated as long as they pick different schema names:

```ts
const tenantA = await createZuno({
  database: { connectionString: SHARED_DB_URL, schema: 'zuno',       runMigrations: true },
  // …
});
const tenantB = await createZuno({
  database: { connectionString: SHARED_DB_URL, schema: 'zuno_app2',  runMigrations: true },
  // …
});
// tenantA's sessions / messages / events are invisible to tenantB and vice versa.
```

Each schema has its own `__drizzle_migrations` tracking table, so the two installs version independently. Schema names must match the Postgres unquoted-identifier shape (`[a-zA-Z_][a-zA-Z0-9_]{0,62}`); anything else throws at `createPostgresStorage`-time.

## Embedding vs. service deployment

The SDK is for **embedding Zuno in a Node app** (Hono, Fastify, Express, Next.js route handlers, plain scripts). If you instead want to run Zuno as a separate service with HTTP/SSE access (Slack bridge, CLI, external products), use the `apps/api-gateway` deployment target — it consumes the same internal packages over HTTP. The two paths are not mutually exclusive: a single Postgres instance can host both an embedded SDK and a deployed gateway.
