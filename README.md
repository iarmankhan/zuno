# Zuno

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](./package.json)

**A typed, embeddable AI agent harness with sandboxed tool execution, durable storage, and AI SDK v6 native streaming.**

Zuno is a small, opinionated core that you embed in your own Node application or run as a standalone service. Coding is the headline workload, but the harness is general — it runs research, ops automation, data work, and content generation on the same primitives.

```ts
import { createZuno } from "@zuno-ai/sdk";
import { anthropic } from "@ai-sdk/anthropic";

const zuno = await createZuno({
  database: { connectionString: process.env.DATABASE_URL!, runMigrations: true },
  model: anthropic("claude-sonnet-4.6"),
  sandbox: { kind: "local-docker" },
});

const session = await zuno.createSession({ orgId, actor: { kind: "user", userId } });
await zuno.storage.appendMessage({
  sessionId: session.value.id,
  role: "user",
  parts: [{ type: "text", text: "Clone github.com/acme/api and summarise the README." }],
});

// AI SDK v6 stream — pipe straight into `useChat` or `readUIMessageStream`.
const stream = zuno.streamChatTurn({ sessionId: session.value.id });
```

## Why Zuno

- **Embeddable first.** `@zuno-ai/sdk` is the canonical entry point — drop it into any Node app. No service deployment required to get started.
- **Sandboxed execution.** Three pluggable sandbox backends: `direct-system` (in-process, scoped to a working directory), `local-docker` (per-session container), and `daytona` (managed remote VM). Same `Sandbox` interface for all three.
- **Durable, typed event log.** Every turn is persisted to Postgres as an append-only stream of typed `AgentEvent`s. Sessions are crash-recoverable, fully replayable, and stream natively to AI SDK v6 consumers.
- **Plugin-shaped extension.** New capabilities are added as **skills** (markdown) or **plugin implementations** (typed interfaces — `Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`). The harness itself stays small.
- **Hard size budget.** `packages/agent-loop/src/loop.ts` ≤ 500 LOC. `packages/agent-loop/` ≤ 2000 LOC. CI fails on overshoot. This is load-bearing — see [`CONTRIBUTING.md`](./CONTRIBUTING.md).

## Architecture in one paragraph

Zuno is a thin agent harness with four plugin interfaces (`Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`), two concrete modules (`@zuno-ai/auth`, `@zuno-ai/observability`), and the [Vercel AI SDK](https://sdk.vercel.ai) consumed directly. The agent loop is capped at 500 LOC; the harness package at 2000 LOC; both enforced by CI. New capabilities arrive as skills (markdown) or plugins (typed interface implementations), never as harness code.

## Repository layout

```
apps/
  api-gateway/       HTTP + SSE service that wraps the SDK
  chat-bot/          Slack / Telegram / Teams / Discord / Linear adapter
  cli/               `zuno run "..."` developer CLI
packages/
  sdk/               @zuno-ai/sdk — canonical embedding surface
  agent-loop/        The 500-LOC loop. The core.
  shared/            Typed events, Zod schemas, shared primitives
  storage/           Postgres event log + sessions/messages/tasks
  sandbox/           Sandbox interface + conformance suite
  sandbox-direct-system/ Same-process sandbox scoped to a working dir
  sandbox-local-docker/  Per-session Docker container
  sandbox-daytona/   Daytona-managed remote VM
  memory/            User/org/team/global memory layers
  skills/            Filesystem-walking SkillRepository
  ai-sdk-stream/     AgentEvent → UIMessageChunk (v6) translator
  auth/              better-auth wrapper with org/team multi-tenancy
  observability/     OpenTelemetry + Langfuse adapters
  chat-bot-glue/     Markdown → platform-native message rendering
  tooling/           ESLint boundary rules, LOC budget, codegen
skills/              Bundled skills (markdown): git, npm, memory, ...
evals/               Task definitions, judges, baseline, runner
infra/               Local-dev docker-compose (Postgres + Langfuse)
```

## Quick start

### Embedded (recommended)

See [`packages/sdk/README.md`](./packages/sdk/README.md) for the full guide.

```bash
pnpm add @zuno-ai/sdk ai pg drizzle-orm
pnpm add @ai-sdk/anthropic   # or another AI SDK provider
```

### Standalone (API + CLI)

```bash
# 1. Clone and install
git clone https://github.com/iarmankhan/zuno && cd zuno
pnpm install

# 2. Start dependencies (Postgres + Langfuse)
pnpm db:up

# 3. Configure model creds (Anthropic, OpenAI, or Vercel AI Gateway)
cp .env.example .env  # then edit

# 4. Run the gateway
pnpm --filter @zuno-ai/api-gateway dev

# 5. From another shell — run a task
pnpm --filter @zuno-ai/cli zuno run "list the files in this repo"
```

## Sandbox backends

| Kind | Isolation | Use case |
|---|---|---|
| `direct-system` | Filesystem scope to a working dir; host network | Embedded SDK, single-tenant tools, fastest iteration |
| `local-docker` | Per-session container | Dev, untrusted code from a single tenant |
| `daytona` | Managed remote VM, full network egress controls | Multi-tenant production |

All three implement the same `Sandbox` interface and pass the same conformance suite (`packages/sandbox/src/conformance/`). Swap them by changing one config field.

## Skills

A skill is a markdown file with a YAML frontmatter contract. The harness loads skills from a filesystem tree (org → user → repo precedence), the model invokes them by name, and the dispatch layer prompts the model with the skill body. Bundled skills live under [`skills/`](./skills/):

- `git/` — clone, branch, diff, commit
- `npm/` — install, run scripts, inspect package.json
- `memory/` — write/read user, team, org memory
- `dispatch-plan/` — plan-before-act control flow
- `mcp-runner/` — proxy to MCP servers
- `journal-this/`, `org-rules/`

Writing your own skill is just a markdown file in the right directory — no code changes.

## Memory

Four layers, written and read through the `MemoryProvider` interface:

1. **User** — preferences and facts about the current end-user
2. **Team / Org** — shared norms within a tenant
3. **Repo / Project** — project-specific conventions discovered during a session
4. **Global** — installation-wide policies (rare, mostly admin)

The default `@zuno-ai/memory` provider stores memories in Postgres alongside the event log; swap in a custom provider for vector stores or other backends.

## Status

Zuno is in active development. The agent loop, storage layer, sandbox abstraction, multi-tenant auth, and AI SDK v6 stream translation are all in place; the public SDK surface ([`@zuno-ai/sdk`](./packages/sdk)) is the canonical embedding path and is staged for a `0.1.0` release on GitHub Packages. Current focus is hardening the eval suite, sandbox lifecycle, and production-readiness.

We do not recommend running Zuno in production yet. We do recommend trying it.

## Development

Full contributor guide: [`CONTRIBUTING.md`](./CONTRIBUTING.md).

```bash
pnpm install
pnpm db:up           # local Postgres + Langfuse via docker-compose
pnpm ci              # typecheck + lint + LOC budget + tests + fast evals
pnpm eval:run        # full eval suite (needs Docker + a model API key)
```

## License

MIT — see [`LICENSE`](./LICENSE).
