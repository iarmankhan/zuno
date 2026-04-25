# Zuno Architecture

This document describes the load-bearing structure: the four plugin interfaces, the two concrete modules, and the discipline rules that keep the harness thin.

For the canonical implementation reference (signatures, schema, milestones), see [`TECH_SPEC.md`](./TECH_SPEC.md).

## The four plugin interfaces

The agent loop accepts exactly four constructor dependencies. Each is a typed interface in its own package; each ships a default implementation; each has a conformance test suite that all implementations must pass.

| Interface | Default impl | Why a plugin (≥2 real impls M1–M4) |
|---|---|---|
| `Storage` | `@zuno/storage` (Postgres) | Owns sessions, messages, tasks, events, schedules, working_copies, memory rows. Postgres for M1; SQLite plausible for self-hosters. |
| `Sandbox` | `@zuno/sandbox-local-docker` (M1) | Docker for dev; Daytona/Sprites for production (M2); self-hosted Firecracker possible. |
| `MemoryProvider` | `@zuno/memory` (built-in Postgres) | Built-in for M1; mem0 / honcho / episodic-recall plugins in M3+. **Only plugin allowed to register tools** (the `memory` tool). |
| `SkillRepository` | `@zuno/skills` (filesystem) | Filesystem for M1; marketplace registry in M4. |

## The two concrete modules

These ship as packages but expose direct typed APIs — no plugin interface, no conformance suite, no constructor injection into the agent loop. Apps wire them in directly.

| Module | What it composes |
|---|---|
| `@zuno/auth` | Better Auth (`organization`, `sso`, `api-key` plugins) + GitHub App client + service-account permission resolver. SSO plugin is OIDC-only; SAML/SCIM customers federate via Authentik or Zitadel. |
| `@zuno/observability` | Langfuse instrumentation wrappers + sandbox-tick emitter + cost recorder. |

These exist as concrete modules because no ≥2 distinct implementations are needed M1–M4. OIDC federation is configuration of the same Better Auth code path, not a different implementation. Langfuse is the single observability target.

## Things that are NOT plugin interfaces

- **`ModelProvider`** — there isn't one. The agent loop consumes Vercel AI SDK directly. Budget assertion, retry-with-backoff, and the ~5-reason `ModelError` classifier are utility functions in `@zuno/agent-loop` (`budget.ts`, `retry.ts`, `classifier.ts`).
- **`EventStream`** — there isn't one. Event persistence/replay/subscribe are methods on `Storage`. The SSE delivery helper that maps Storage events onto an HTTP response stream lives in `apps/api-gateway/src/sse.ts`.
- **`Auth`** — concrete module, see above.

The PRD's earlier framing called these out as "primitives." The framing was imprecise — adding interfaces with one real implementation is exactly the kind of premature abstraction that bloated the previous attempt.

## Universal type contracts

Live in `@zuno/shared` and are importable by every package:

- `Tool`, `ToolContext` — shape of a tool the agent can call
- `Skill`, `LoadedSkill` — shape of a skill loaded from a `SkillRepository`
- `AgentEvent` — discriminated union of all events emitted to the event log
- `ChatMessage` — multimodal message shape (text/image/tool-call/tool-result parts)
- Branded ID types: `UserId`, `OrgId`, `SessionId`, `TaskId`, `WorkingCopyId`, `MessageId`, `EventSequence`, `ScheduleId`, `ServiceAccountId`, `RepoId`, `SkillId`
- `Result<T, E>` helpers (re-exported from `neverthrow`)

These are NOT plugin interfaces. They are shapes used everywhere.

## Discipline rules

1. **Agent loop file ≤ 500 LOC.** `packages/agent-loop/src/loop.ts`. CI fails on overshoot.
2. **Agent loop package ≤ 2000 LOC.** `packages/agent-loop/`. CI fails on overshoot.
3. **Agent loop imports only `@zuno/shared` and plugin *interfaces*.** Never concrete plugin implementations. Never `pg`, `langfuse`, `better-auth` directly. Allowed: `ai`, `@ai-sdk/*` (Vercel AI SDK).
4. **Plugin impl packages cannot import each other.** Custom rule `no-cross-plugin-impl-import`.
5. **Only `@zuno/memory` may export `toolDefinitions()`.** Custom rule `only-memory-plugin-registers-tools`.
6. **`@zuno/auth` and `@zuno/observability` are NOT importable by `@zuno/agent-loop`.** They are wired in by apps.
7. **Bundled skills are markdown only.** Files under `skills/` cannot contain TypeScript.
8. **No `any`. No `as` casts. No `@ts-ignore`/`@ts-expect-error` without a comment justifying why.**

## Composition (where plugins meet apps)

Each app under `apps/` is a composition root. It imports the four plugin implementations it wants, the two concrete modules, the agent loop, and wires them:

```typescript
// apps/api-gateway/src/compose.ts (illustrative)
import { createAgentLoop } from '@zuno/agent-loop';
import { createPostgresStorage } from '@zuno/storage';
import { createDockerSandbox } from '@zuno/sandbox-local-docker';
import { createBuiltinMemory } from '@zuno/memory';
import { createFsSkillRepository } from '@zuno/skills';

export function compose(env: Env) {
  const storage = createPostgresStorage({ connectionString: env.DATABASE_URL });
  const sandbox = createDockerSandbox({ /* ... */ });
  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({ /* ... */ });
  return createAgentLoop({ storage, sandbox, memory, skills });
}
```

That's the only place concrete plugin classes touch each other. Anywhere else is a boundary violation.
