# Zuno — Technical Specification

**Status:** Draft v0.1
**Date:** 2026-04-25
**Companion docs:** `PRD.md` (product scope), `HANDOFF.md` (session context)
**Audience:** Engineering team and OSS contributors

This document translates the PRD into concrete engineering scope: monorepo layout, exact TypeScript interfaces, plugin contracts, schema DDL, REST/SSE API, deployment topology, CI configuration, and the M1→M4 milestone plan. It is the authoritative implementation reference.

---

## 0. Conventions

- **Runtime:** Node.js 22 LTS minimum, `"type": "module"`. Bun supported as a dev runtime; production targets Node.
- **Language:** TypeScript 5.6+, strict mode + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`. NO `any`, NO `as` casts. No `// @ts-ignore` / `// @ts-expect-error` without a justifying comment.
- **IDs are branded types**, never plain strings: `UserId`, `OrgId`, `SessionId`, `TaskId`, `WorkspaceId`, `WorkingCopyId`, `MessageId`, `EventSequence`, `ScheduleId`, `ServiceAccountId`, `RepoId`, `SkillId`.
- **Errors:** fallible operations return `Result<T, E>` from `neverthrow`. Throwing reserved for programmer errors and OOM. Domain errors are discriminated unions: `{ kind: 'permission_denied'; reason: string } | { kind: ... }`.
- **State** uses discriminated unions, never enum strings: `type RunState = { kind: 'running' } | { kind: 'waiting_on_children'; childIds: TaskId[] } | { kind: 'completed' } | { kind: 'failed'; reason: FailureReason }`.
- **Zod schemas at every boundary:** HTTP request/response, DB row → domain, LLM output, webhook payloads, skill frontmatter. Schema is source of truth; types via `z.infer`.
- **SQL is snake_case. TS is camelCase.** Mapping happens at the storage boundary.
- **Package manager:** pnpm with workspaces. **Build:** Turborepo. **Lint:** ESLint flat config.
- **License:** MIT for all packages.
- **Comments:** none on what code does. Comments only on WHY when non-obvious. ARCHITECTURE.md and CONTRIBUTING.md carry the rationale prose.

---

## 1. Monorepo layout

```
zuno/
├── package.json                 # workspace root, scripts only
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
├── eslint.config.ts             # flat config; layered presets
├── .github/workflows/
│   ├── ci.yml                   # type-check, lint, test, LOC budget
│   └── release.yml              # changesets-based publishing
├── PRD.md
├── HANDOFF.md
├── TECH_SPEC.md                 # this doc
├── ARCHITECTURE.md              # the four plugin interfaces, two concrete modules, discipline rules
├── CONTRIBUTING.md              # before-you-add-to-harness rule
├── LICENSE
├── README.md
├── packages/
│   ├── shared/                  # @zuno/shared — branded types, Result helpers, base Zod, AgentEvent, Tool/Skill type contracts
│   ├── agent-loop/              # @zuno/agent-loop — THE HARNESS, ≤500 LOC for loop, ≤2000 total. Uses Vercel AI SDK directly.
│   ├── storage/                 # @zuno/storage — Storage interface + Postgres impl + drizzle-kit migrations. Owns events table.
│   ├── sandbox/                 # @zuno/sandbox — Sandbox interface + conformance suite
│   ├── sandbox-local-docker/    # @zuno/sandbox-local-docker — M1 dev adapter
│   ├── sandbox-daytona/         # @zuno/sandbox-daytona — M2+ adapter (lazy install)
│   ├── sandbox-sprites/         # @zuno/sandbox-sprites — M2+ adapter (lazy install)
│   ├── memory/                  # @zuno/memory — MemoryProvider interface + builtin Postgres provider. Only plugin allowed to register tools.
│   ├── memory-mem0/             # @zuno/memory-mem0 — optional plugin (M3+)
│   ├── memory-honcho/           # @zuno/memory-honcho — optional plugin (M3+)
│   ├── skills/                  # @zuno/skills — SkillRepository interface + fs impl + frontmatter parser
│   ├── auth/                    # @zuno/auth — concrete module: Better Auth + service-account perms (no plugin interface; no repo concepts)
│   ├── observability/           # @zuno/observability — concrete module: Langfuse wrappers (no plugin interface)
│   ├── chat-bot-glue/           # @zuno/chat-bot-glue — Storage event subscriber → Chat SDK Thread mapping
│   ├── sdk/                     # @zuno/sdk — public TS SDK for embedding
│   └── tooling/
│       ├── eslint-config/       # @zuno/eslint-config
│       ├── tsconfig/            # @zuno/tsconfig (base configs)
│       └── boundary-rules/      # @zuno/boundary-rules (custom ESLint plugin: no-cross-plugin-impl-import + only-memory-plugin-registers-tools)
├── apps/
│   ├── api-gateway/             # Hono service: REST + SSE + worker process
│   ├── web/                     # Next.js dashboard (AI Elements + AI SDK UI)
│   ├── cli/                     # @zuno/cli — Node CLI client
│   └── chat-bot/                # Vercel Chat SDK bot deployment
├── skills/                      # Bundled skills shipped with the platform
│   ├── git/
│   ├── npm/
│   ├── dispatch-plan/
│   ├── journal-this/
│   ├── memory/
│   ├── manage-schedules-vercel/
│   ├── manage-schedules-eventbridge/
│   ├── manage-schedules-cloudflare/
│   ├── manage-schedules-self-hosted/
│   └── mcp-runner/
├── infra/
│   ├── docker-compose.yml       # local dev: postgres + langfuse + minio
│   ├── self-host/               # docker-compose + helm chart for self-hosted prod
│   └── terraform/               # optional, for hosted SaaS deployment
└── tools/
    ├── loc-budget.ts            # CI script enforcing harness LOC cap
    └── seed.ts                  # dev seed data
```

### 1.1 Dependency graph (enforced by `@zuno/boundary-rules`)

```
                    ┌──────────────┐
                    │  @zuno/sdk   │
                    └──────┬───────┘
                           ▼
                    ┌──────────────┐
                    │ @zuno/agent- │   ← cannot import any concrete impl
                    │     loop     │     accepts 4 plugins via constructor
                    └──┬──┬──┬──┬──┘   uses Vercel AI SDK directly
                       │  │  │  │
            ┌──────────┘  │  │  └──────────┐
            ▼             ▼  ▼             ▼
   @zuno/storage  @zuno/sandbox  @zuno/memory  @zuno/skills
        │             │             │             │
        └─────────────┴─────────────┴─────────────┘
                          │
                          ▼
              @zuno/shared (Tool, Skill, AgentEvent, Result, branded IDs, Zod base)
                          ▲
                          │ (every package imports)
```

Rules enforced at CI:

- `@zuno/agent-loop` imports ONLY: `@zuno/shared`, the *interface* exports of the four plugin packages, and `ai` / `@ai-sdk/*` (Vercel AI SDK). Never concrete plugin implementations. Never `pg`, `langfuse`, `better-auth`, etc., directly.
- `@zuno/auth` and `@zuno/observability` are concrete modules — apps wire them in. The agent loop does NOT import them.
- `apps/*` are composition roots. They import all needed packages and wire them.
- `@zuno/shared` has zero internal Zuno dependencies.
- No package imports an `apps/*` directory.
- Plugin impl packages cannot import each other (custom rule `no-cross-plugin-impl-import`).
- Only `@zuno/memory` may export `toolDefinitions` (custom rule `only-memory-plugin-registers-tools`).
- Bundled skills (`skills/`) are markdown only. No TypeScript.

---

## 2. Built-in tools (the seven harness primitives)

The agent calls these as tools during a turn. They live in `@zuno/agent-loop`, are exported as a closed set, and cannot be added to from outside the package. Skills can WRAP them (compose into higher-level workflows) but cannot REPLACE them.

Each built-in tool delegates to the injected `Sandbox` for actual work; the harness owns the schema and the contract, the sandbox owns execution.

```typescript
// packages/agent-loop/src/built-in-tools.ts

import { z } from 'zod';
import type { Tool, ToolContext } from '@zuno/shared';

export const ReadInput = z.object({
  path: z.string().min(1),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(2000).optional(),
});

export const ReadOutput = z.object({
  path: z.string(),
  content: z.string(),
  truncated: z.boolean(),
  totalLines: z.number().int().nonnegative(),
});

export const read: Tool<typeof ReadInput, typeof ReadOutput> = {
  name: 'read',
  description: 'Read a file from the working copy. Optionally seek to an offset and limit lines.',
  inputSchema: ReadInput,
  outputSchema: ReadOutput,
  execute: async (input, ctx) => ctx.sandbox.readFile(ctx.workingCopyId, input),
};

// write, edit, bash, fetch, glob, load_skill follow the same pattern.
```

Names and exact schemas:

| Tool | Description | Input | Output |
|------|-------------|-------|--------|
| `read` | Read file (offset/limit optional) | `{path, offset?, limit?}` | `{content, truncated, totalLines}` |
| `write` | Create or overwrite file | `{path, content}` | `{path, bytesWritten}` |
| `edit` | Replace exact substring (must match exactly once unless `replaceAll: true`) | `{path, oldString, newString, replaceAll?}` | `{path, occurrencesReplaced}` |
| `bash` | Execute shell command in working copy. 10-min default timeout, configurable. | `{command, timeoutMs?, env?}` | `{stdout, stderr, exitCode, durationMs, truncated}` |
| `fetch` | HTTP request from sandbox. URL allowlist enforced by sandbox. | `{url, method?, headers?, body?}` | `{status, headers, body, truncated}` |
| `glob` | Find files by pattern in working copy | `{pattern, cwd?}` | `{paths: string[]}` |
| `load_skill` | Load full SKILL.md content + supporting files manifest | `{name}` | `{name, frontmatter, body, skillDir, supportingFiles}` |

**Invariants:**

- All seven tools are idempotent-safe to retry from the agent's perspective: if a tool errors, the model sees the error and decides. Idempotency for write/edit/bash is the SKILL author's responsibility (writing to a stable path = idempotent; appending logs = not idempotent).
- All seven tools accept `signal: AbortSignal` via `ToolContext`. Long-running calls (especially `bash`) honor cancellation.
- Tools surface errors via `Result.err`, never thrown. Programmer errors (schema mismatch caught at runtime by Zod) throw — those indicate harness bugs, not tool failures.
- Tools cannot be replaced; can be DISABLED per delegation via `delegate_task({ disabledTools })`.

---

## 3. Plugin interfaces (the four extension points)

Four typed contracts the agent loop accepts as constructor dependencies: `Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`. Each lives in its own package; each ships a default implementation; each has a conformance test suite.

Two further dependencies — `@zuno/auth` and `@zuno/observability` — are wired into apps but are NOT plugin interfaces. They ship as concrete modules because no ≥2 distinct implementations are needed M1–M4 (OIDC federation is configuration of the same Better Auth implementation; Langfuse instrumentation is the single observability target).

Vercel AI SDK is consumed directly by `@zuno/agent-loop` — no `ModelProvider` wrapper interface. Budget assertion, retry-with-backoff, and the ~5-reason `ModelError` classifier are utility functions in `@zuno/agent-loop` (`budget.ts`, `retry.ts`, `classifier.ts`), not a plugin contract.

Event persistence/replay/subscribe are methods on `Storage` (see §3.1). The SSE delivery helper that maps Storage events onto an HTTP response stream lives in `apps/api-gateway/src/sse.ts` — also not a plugin.

### 3.1 `Storage` — `@zuno/storage`

```typescript
export interface Storage {
  // Sessions
  createSession(input: CreateSessionInput): Promise<Result<Session, StorageError>>;
  getSession(id: SessionId): Promise<Result<Session, StorageError>>;
  listSessionsForUser(userId: UserId, opts: ListOpts): Promise<Result<Session[], StorageError>>;
  updateSessionState(id: SessionId, state: SessionState): Promise<Result<void, StorageError>>;
  setHeartbeat(id: SessionId, at: Date): Promise<Result<void, StorageError>>;
  reapStaleSessions(thresholdMs: number): Promise<Result<SessionId[], StorageError>>;

  // Tasks (sub-agent dispatch)
  createTask(input: CreateTaskInput): Promise<Result<Task, StorageError>>;
  getTask(id: TaskId): Promise<Result<Task, StorageError>>;
  listChildTasks(parentSessionId: SessionId): Promise<Result<Task[], StorageError>>;
  updateTaskStatus(id: TaskId, status: TaskStatus): Promise<Result<void, StorageError>>;

  // Events (append-only with monotonic sequence)
  appendEvent(input: AppendEventInput): Promise<Result<EventRow, StorageError>>;
  getEvents(sessionId: SessionId, after?: EventSequence): Promise<Result<EventRow[], StorageError>>;
  subscribeEvents(sessionId: SessionId, after?: EventSequence): AsyncIterable<EventRow>;

  // Schedules
  createSchedule(input: CreateScheduleInput): Promise<Result<Schedule, StorageError>>;
  getSchedule(id: ScheduleId): Promise<Result<Schedule, StorageError>>;
  listDueSchedules(at: Date): Promise<Result<Schedule[], StorageError>>;
  markScheduleFired(id: ScheduleId, nextRunAt: Date): Promise<Result<void, StorageError>>;
  pauseSchedule(id: ScheduleId, reason: string): Promise<Result<void, StorageError>>;

  // Workspaces
  upsertWorkspace(input: UpsertWorkspaceInput): Promise<Result<Workspace, StorageError>>;
  getWorkspace(orgId: OrgId, repoId: RepoId): Promise<Result<Workspace | null, StorageError>>;
  createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<WorkingCopy, StorageError>>;
  destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, StorageError>>;

  // Memory
  listOrgMemory(orgId: OrgId): Promise<Result<MemoryEntry[], StorageError>>;
  listUserMemory(orgId: OrgId, userId: UserId): Promise<Result<MemoryEntry[], StorageError>>;
  appendMemory(input: AppendMemoryInput): Promise<Result<MemoryEntry, StorageError>>;
  removeMemory(id: MemoryEntryId): Promise<Result<void, StorageError>>;
  appendMemoryDraft(input: AppendMemoryDraftInput): Promise<Result<MemoryDraft, StorageError>>;
  listMemoryDrafts(orgId: OrgId): Promise<Result<MemoryDraft[], StorageError>>;
  promoteMemoryDraft(id: MemoryDraftId): Promise<Result<MemoryEntry, StorageError>>;

  // Messages — note: appendMessage / updateMessageParts use AI SDK UIMessagePart shape
  appendMessage(input: AppendMessageInput): Promise<Result<Message, StorageError>>;
  updateMessageParts(messageId: MessageId, parts: readonly UIMessagePart[]): Promise<Result<void, StorageError>>;
  getMessages(sessionId: SessionId, opts?: ListOpts): Promise<Result<Message[], StorageError>>;

  // Transactions
  transaction<T>(fn: (tx: Storage) => Promise<Result<T, StorageError>>): Promise<Result<T, StorageError>>;

  // Lifecycle: release any held resources (DB pool etc.). Idempotent.
  close(): Promise<void>;
}

export type StorageError =
  | { kind: 'not_found'; resource: string; id: string }
  | { kind: 'conflict'; reason: string }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'invariant_violation'; reason: string };
```

**Default implementation:** `@zuno/storage` exports `createPostgresStorage(config: { connectionString, schema?, poolSize? })` returning a `Storage`. Uses `pg` with connection pooling. Zod-validates DB rows on read; throws on schema mismatch (programmer error, not domain error).

**Conformance test suite:** `@zuno/storage/conformance` exports `runStorageConformance(factory: () => Promise<Storage>)` — runs ~80 tests covering CRUD, ordering invariants, transactional rollback, heartbeat reaper.

### 3.2 `Sandbox` — `@zuno/sandbox`

```typescript
export interface Sandbox {
  provisionWorkspace(input: ProvisionWorkspaceInput): Promise<Result<Workspace, SandboxError>>;
  snapshot(workspaceId: WorkspaceId): Promise<Result<SnapshotId, SandboxError>>;
  createWorkingCopy(input: CreateWorkingCopyInput): Promise<Result<WorkingCopy, SandboxError>>;
  destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;
  pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;
  resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;

  // File operations (used by built-in tools)
  readFile(id: WorkingCopyId, input: ReadInput): Promise<Result<ReadOutput, SandboxError>>;
  writeFile(id: WorkingCopyId, input: WriteInput): Promise<Result<WriteOutput, SandboxError>>;
  editFile(id: WorkingCopyId, input: EditInput): Promise<Result<EditOutput, SandboxError>>;
  glob(id: WorkingCopyId, input: GlobInput): Promise<Result<GlobOutput, SandboxError>>;

  // Execution
  exec(id: WorkingCopyId, input: ExecInput, signal: AbortSignal): Promise<Result<ExecOutput, SandboxError>>;
  fetchHttp(id: WorkingCopyId, input: FetchInput, signal: AbortSignal): Promise<Result<FetchOutput, SandboxError>>;

  // Lifecycle
  health(): Promise<Result<{ ok: true } | { ok: false; reason: string }, SandboxError>>;
}

export type SandboxError =
  | { kind: 'not_provisioned'; reason: string }
  | { kind: 'unhealthy'; reason: string }
  | { kind: 'timeout'; reason: string }
  | { kind: 'permission_denied'; reason: string }
  | { kind: 'unavailable'; reason: string };
```

**Implementations shipped:**
- `@zuno/sandbox-local-docker` — M1, dev/local. Spawns a Docker container per working copy from a base image. Snapshot via `docker commit`. NO BAA path (local only).
- `@zuno/sandbox-daytona` — M2+, optional. Wraps Daytona's API.
- `@zuno/sandbox-sprites` — M2+, optional. Wraps Sprites' Firecracker microVMs.

**Conformance suite:** `@zuno/sandbox/conformance` runs ~50 tests: provision-snapshot-restore roundtrip, file-ops correctness, exec stdout/stderr/exit, signal cancellation, two-children-share-workspace correctness, pause/resume across hibernation.

### 3.3 `MemoryProvider` — `@zuno/memory`

```typescript
export interface MemoryProvider {
  readonly name: string;

  // System prompt block at session start
  buildSystemPromptBlock(scope: MemoryScope): Promise<Result<string, MemoryError>>;

  // Pre-turn recall (optional context augmentation)
  prefetch(scope: MemoryScope, query: string): Promise<Result<string, MemoryError>>;

  // Post-turn sync (decide what's worth remembering — optional)
  syncTurn(scope: MemoryScope, input: SyncTurnInput): Promise<Result<void, MemoryError>>;

  // Tools the provider exposes to the agent
  toolDefinitions(): readonly Tool[];
  handleToolCall(name: string, args: unknown, scope: MemoryScope): Promise<Result<unknown, MemoryError>>;
}

export type MemoryScope = { orgId: OrgId; userId: UserId | null };

export type MemoryError =
  | { kind: 'over_limit'; reason: string }
  | { kind: 'threat_blocked'; pattern: string }
  | { kind: 'permission_denied'; reason: string }
  | { kind: 'unavailable'; reason: string };
```

**Default implementation:** `createBuiltinMemory(storage: Storage, config?)` returns a provider that:
- Renders user_memory + org_memory entries as the always-loaded block (frozen at session start).
- Exposes ONE `memory` tool with `add | replace | remove | read | target=user|org`.
- Threat-scans on write using a vendored set of patterns (port from Hermes' `_MEMORY_THREAT_PATTERNS`).
- Wraps recall in `<memory-context>` fence + system note.
- Char-bounded; oldest-first eviction.

**One external provider slot.** A second non-builtin provider registered triggers a warning and is rejected. Plugins shipped in M3+: `@zuno/memory-mem0`, `@zuno/memory-honcho`. Layer 2c (Graphiti) is a v2-roadmap experimental provider, not v1.

**Tool-registration constraint.** `MemoryProvider` is the **only** plugin permitted to expose `toolDefinitions()` and register tools into the agent loop. The single tool it registers is `memory`. The custom ESLint rule `@zuno/boundary-rules/only-memory-plugin-registers-tools` fails CI if any other plugin package exports a `toolDefinitions` function. Built-in tools (the seven harness primitives) live in `@zuno/agent-loop/built-in-tools.ts` and are the only other source of tools.

### 3.4 `SkillRepository` — `@zuno/skills`

```typescript
export interface SkillRepository {
  list(scope: SkillScope): Promise<Result<readonly SkillSummary[], SkillError>>;
  load(scope: SkillScope, name: string): Promise<Result<LoadedSkill, SkillError>>;
  loadSupporting(scope: SkillScope, name: string, relPath: string): Promise<Result<string, SkillError>>;
}

export type SkillScope = { orgId: OrgId; userId: UserId; repoId: RepoId | null };

export type SkillError =
  | { kind: 'not_found'; name: string }
  | { kind: 'invalid_frontmatter'; reason: string }
  | { kind: 'threat_blocked'; pattern: string }
  | { kind: 'forbidden_traversal'; reason: string };
```

**Default implementation:** filesystem-backed. Discovery walks priority order `org-active-skills/` → `user-skills/{userId}/` → `repo-skills/.zuno/skills/`. Frontmatter parsed with a Zod-validated schema (port from pi-coding-agent's spec). Threat-scans body on load (port Hermes' `_INJECTION_PATTERNS`). Path-traversal guard on `loadSupporting`.

---

## 3a. Concrete modules (no plugin interface)

These ship as packages but expose direct typed APIs — no constructor injection into the agent loop, no conformance suite. Apps wire them in directly.

### 3a.1 `@zuno/auth`

Composes:

- **Better Auth** (MIT, in-process with Hono) with the `organization`, `sso`, and `api-key` plugins.
- ~~GitHub App client for repo-permission delegation.~~ **Removed during M2.** The harness does not enforce repo permissions; the git host does (the clone either succeeds or fails on auth). Credentials needed for clone flow into the sandbox via the generic `org_secrets` mechanism (#47). `canAccessRepo` is deleted from `@zuno/auth`.
- **Service-account permission resolver** over `service_accounts` and `service_account_permissions` tables.

Exports concrete functions, not an interface:

```typescript
export function authenticate(token: string): Promise<Result<Identity, AuthError>>;
export function authorize(input: AuthorizeInput): Promise<Result<AuthorizeDecision, AuthError>>;
// canAccessRepo was deleted during M2 walk-back. Repo access is the git host's responsibility,
// enforced at clone/push time via env-injected credentials (see #47 and `@zuno/storage`'s
// org_secrets methods). The harness does not know what repos are.
export function createServiceAccount(input: CreateServiceAccountInput): Promise<Result<ServiceAccount, AuthError>>;
export function rotateServiceAccountKey(id: ServiceAccountId): Promise<Result<{ apiKey: string }, AuthError>>;
```

**SSO scope.** Better Auth's `sso` plugin is **OIDC-only**. SAML and SCIM are NOT supported by the plugin. Customers requiring SAML/SCIM deploy Authentik or Zitadel as their IdP and federate to Zuno via OIDC — the implementation path is configuration of the same Better Auth setup, not a different code path. Documented in `docs/COMPLIANCE.md`.

### 3a.2 `@zuno/observability`

Langfuse instrumentation wrappers. Concrete functions:

```typescript
export function withLLMTrace<T>(name: string, fn: (span: LangfuseSpan) => Promise<T>): Promise<T>;
export function withToolTrace<T>(name: string, fn: (span: LangfuseSpan) => Promise<T>): Promise<T>;
export function emitSandboxTick(durationMs: number, scope: { orgId: OrgId; sessionId: SessionId }): void;
export function recordCost(scope: { orgId: OrgId; sessionId: SessionId }, costUsd: number): void;
```

The agent loop calls these around every LLM/tool invocation. `apps/api-gateway` calls `emitSandboxTick` from the worker on each `bash` exec.

---

## 4. Database schema

### 4.1 Conventions

- All IDs are UUIDv7 (time-ordered, opaque). One generator helper in `@zuno/shared`.
- Timestamps `timestamptz`, default `now()`. Always store UTC.
- Soft-deletes use `deleted_at` (nullable timestamptz). Hard deletes only for ephemeral `events`/`messages` aged beyond retention.
- All tables have `created_at`, `updated_at` (where mutable).
- Foreign keys with `ON DELETE` set explicitly per relationship.
- Indexes named `idx_<table>_<columns>`; unique indexes `uq_<table>_<columns>`.
- Migrations via `drizzle-kit` (schema-first, TS-native; matches typing posture). Stored in `packages/storage/migrations/`. Drizzle is used for migrations and schema definition only — runtime queries go through `pg` directly to keep the agent loop's transitive dependencies thin.

### 4.2 Auth tables (Better Auth-managed; canonical names from BA)

`users`, `organizations`, `members` (org membership + role), `sessions` (login sessions, NOT agent sessions), `accounts` (OAuth/SSO links), `verification_tokens`, `api_keys` (service account credentials). Better Auth manages migrations for these; we don't hand-write DDL.

### 4.3 Platform tables

```sql
-- Service accounts (non-human callers)
CREATE TABLE service_accounts (
  id              uuid PRIMARY KEY,
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name            text NOT NULL,
  description     text,
  api_key_id      uuid NOT NULL REFERENCES api_keys(id) ON DELETE RESTRICT,
  notify_on_fail  text[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid NOT NULL REFERENCES users(id),
  deleted_at      timestamptz
);
CREATE UNIQUE INDEX uq_service_accounts_org_name ON service_accounts(org_id, name) WHERE deleted_at IS NULL;

CREATE TABLE service_account_permissions (
  service_account_id uuid NOT NULL REFERENCES service_accounts(id) ON DELETE CASCADE,
  scope_kind         text NOT NULL CHECK (scope_kind IN ('repo','skill','schedule','memory_org')),
  scope_value        text NOT NULL,
  permission         text NOT NULL CHECK (permission IN ('read','write','admin')),
  PRIMARY KEY (service_account_id, scope_kind, scope_value, permission)
);

-- Repos registered with the platform
CREATE TABLE repos (
  id              uuid PRIMARY KEY,
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  github_owner    text NOT NULL,
  github_name     text NOT NULL,
  installation_id bigint NOT NULL,
  default_branch  text NOT NULL DEFAULT 'main',
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE UNIQUE INDEX uq_repos_github ON repos(github_owner, github_name) WHERE deleted_at IS NULL;

-- Persistent base workspace per (org, repo)
CREATE TABLE workspaces (
  id              uuid PRIMARY KEY,
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  repo_id         uuid NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
  sandbox_kind    text NOT NULL,                   -- 'local-docker' | 'daytona' | 'sprites'
  sandbox_ref     text NOT NULL,                   -- vendor-specific id
  base_snapshot   text,                            -- vendor-specific snapshot id
  status          text NOT NULL CHECK (status IN ('warming','ready','degraded','destroyed')),
  last_used_at    timestamptz NOT NULL DEFAULT now(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  deleted_at      timestamptz
);
CREATE UNIQUE INDEX uq_workspaces_org_repo ON workspaces(org_id, repo_id) WHERE deleted_at IS NULL;

-- Per-run working copy off a base
CREATE TABLE working_copies (
  id              uuid PRIMARY KEY,
  workspace_id    uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  session_id      uuid NOT NULL,                   -- soft FK to agent_sessions
  sandbox_ref     text NOT NULL,                   -- vendor-specific
  branch_name     text NOT NULL,
  status          text NOT NULL CHECK (status IN ('active','paused','destroyed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  destroyed_at    timestamptz
);
CREATE INDEX idx_working_copies_session ON working_copies(session_id);

-- Agent sessions
CREATE TABLE agent_sessions (
  id                  uuid PRIMARY KEY,
  org_id              uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_kind          text NOT NULL CHECK (actor_kind IN ('user','service_account')),
  actor_id            uuid NOT NULL,
  parent_session_id   uuid REFERENCES agent_sessions(id) ON DELETE SET NULL,
  workspace_id        uuid REFERENCES workspaces(id) ON DELETE SET NULL,
  working_copy_id     uuid REFERENCES working_copies(id) ON DELETE SET NULL,
  state               jsonb NOT NULL,              -- discriminated SessionState
  iteration_budget    int NOT NULL DEFAULT 1000,
  iterations_used     int NOT NULL DEFAULT 0,
  token_budget_usd    numeric(10,4),               -- nullable = inherit org default
  heartbeat_at        timestamptz,
  started_at          timestamptz NOT NULL DEFAULT now(),
  ended_at            timestamptz,
  end_reason          text
);
CREATE INDEX idx_agent_sessions_org ON agent_sessions(org_id);
CREATE INDEX idx_agent_sessions_actor ON agent_sessions(actor_kind, actor_id);
CREATE INDEX idx_agent_sessions_parent ON agent_sessions(parent_session_id);
CREATE INDEX idx_agent_sessions_heartbeat ON agent_sessions(heartbeat_at) WHERE ended_at IS NULL;

-- Append-only message log. Storage = render shape: messages persist as
-- AI SDK UIMessage so useChat / AI Elements consume rows with no converter.
-- Tool messages express via tool-invocation parts on assistant messages,
-- so the role enum drops 'tool' and gains 'data' (AI SDK's data-stream role).
-- updated_at is set on tool-invocation 'call' → 'result' transitions
-- (in-place row update via Storage.updateMessageParts).
CREATE TABLE messages (
  id              uuid PRIMARY KEY,
  session_id      uuid NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('system','user','assistant','data')),
  parts           jsonb NOT NULL,                  -- AI SDK UIMessagePart[]
  attachments     jsonb,                            -- AI SDK Attachment[] | null (experimental_attachments)
  token_count_in  int,
  token_count_out int,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_messages_session_created ON messages(session_id, created_at);

-- Tasks (sub-agent dispatches)
CREATE TABLE tasks (
  id                 uuid PRIMARY KEY,
  parent_session_id  uuid NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  child_session_id   uuid REFERENCES agent_sessions(id) ON DELETE SET NULL,
  brief              jsonb NOT NULL,               -- { goal, context, toolsets, isolated }
  status             text NOT NULL CHECK (status IN ('pending','running','completed','failed','cancelled')),
  artifact_path      text,
  one_line_note      text,
  attempt_count      int NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  ended_at           timestamptz
);
CREATE INDEX idx_tasks_parent ON tasks(parent_session_id);
CREATE INDEX idx_tasks_status_created ON tasks(status, created_at);

-- Append-only event log with monotonic per-session sequence
CREATE TABLE events (
  id              uuid PRIMARY KEY,
  session_id      uuid NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  sequence        bigint NOT NULL,
  kind            text NOT NULL,                   -- e.g. 'agent.tool.called'
  payload         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_events_session_sequence ON events(session_id, sequence);
CREATE INDEX idx_events_session_kind ON events(session_id, kind);

-- Memory entries (Layer 1 user, Layer 2a org)
CREATE TABLE user_memory_entries (
  id              uuid PRIMARY KEY,
  org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content         text NOT NULL,
  char_count      int NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_user_memory_user ON user_memory_entries(org_id, user_id);

CREATE TABLE org_memory_entries (
  id                 uuid PRIMARY KEY,
  org_id             uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  content            text NOT NULL,
  char_count         int NOT NULL,
  source             text NOT NULL CHECK (source IN ('admin','promoted_draft')),
  created_by_user_id uuid REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_org_memory_org ON org_memory_entries(org_id);

-- Layer 2b: drafts queue (M3)
CREATE TABLE org_memory_drafts (
  id                 uuid PRIMARY KEY,
  org_id             uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  draft_kind         text NOT NULL CHECK (draft_kind IN ('memory','skill')),
  proposed_content   text NOT NULL,
  source_session_id  uuid REFERENCES agent_sessions(id) ON DELETE SET NULL,
  status             text NOT NULL CHECK (status IN ('pending','approved','rejected')),
  reviewed_by        uuid REFERENCES users(id),
  reviewed_at        timestamptz,
  promoted_to_id     uuid,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_drafts_org_status ON org_memory_drafts(org_id, status);

-- Schedules
CREATE TABLE schedules (
  id                    uuid PRIMARY KEY,
  org_id                uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  service_account_id    uuid NOT NULL REFERENCES service_accounts(id) ON DELETE CASCADE,
  cron_expr             text NOT NULL,
  prompt_template       text NOT NULL,
  repo_id               uuid REFERENCES repos(id) ON DELETE SET NULL,
  output_destination    jsonb NOT NULL,           -- { kind: 'slack' | 'pr_comment' | 'linear' | 'audit_log', config: {...} }
  active                boolean NOT NULL DEFAULT true,
  fail_count            int NOT NULL DEFAULT 0,
  max_fail_before_pause int NOT NULL DEFAULT 3,
  paused_at             timestamptz,
  paused_reason         text,
  last_fired_at         timestamptz,
  next_run_at           timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid NOT NULL REFERENCES users(id),
  deleted_at            timestamptz
);
CREATE INDEX idx_schedules_due ON schedules(next_run_at) WHERE active = true AND paused_at IS NULL AND deleted_at IS NULL;

-- Webhook triggers (M3)
CREATE TABLE triggers (
  id                  uuid PRIMARY KEY,
  org_id              uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  service_account_id  uuid NOT NULL REFERENCES service_accounts(id),
  event_kind          text NOT NULL,             -- 'github.pull_request.opened' etc.
  match_filter        jsonb NOT NULL,            -- e.g. { repo: 'foo/bar', labels: ['ai-review'] }
  prompt_template     text NOT NULL,
  output_destination  jsonb NOT NULL,
  active              boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid NOT NULL REFERENCES users(id),
  deleted_at          timestamptz
);
CREATE INDEX idx_triggers_kind ON triggers(event_kind) WHERE active = true AND deleted_at IS NULL;

-- Chat thread mapping (Chat SDK threads ↔ agent sessions)
CREATE TABLE chat_thread_session_map (
  thread_key   text PRIMARY KEY,                  -- platform:thread_id
  session_id   uuid NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  org_id       uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform     text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_chat_map_session ON chat_thread_session_map(session_id);

-- Org config (per-customer compliance posture etc.)
CREATE TABLE org_config (
  org_id             uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  requires_baa       boolean NOT NULL DEFAULT false,
  data_residency     text,
  default_model      text,
  default_sandbox    text NOT NULL DEFAULT 'local-docker',
  monthly_budget_usd numeric(10,2),
  budget_policy      text CHECK (budget_policy IN ('block_new','terminate_all','warn_only')),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
```

### 4.4 Retention

- `events`: keep 90 days, then archive to cold storage (S3/object store) and prune. Only the last 90 days power live SSE replay.
- `messages`: keep indefinitely (durable artifact of the run).
- `agent_sessions`: keep indefinitely.
- `tasks`: keep indefinitely.
- `working_copies`: hard-delete row when sandbox destroys the working copy.

---

## 5. REST + SSE API contract

Hosted by `apps/api-gateway` (Hono). All requests authenticated via Better Auth session token (header `Authorization: Bearer <token>`) or service-account API key (header `X-Zuno-API-Key: <key>`).

### 5.1 Conventions

- All request/response bodies validated by Zod.
- Errors follow Problem Details (RFC 9457): `{ type, title, status, detail, instance }`.
- Idempotency for mutating endpoints via `Idempotency-Key` header on `POST`s where applicable.

### 5.2 Endpoints

```typescript
// POST /agent/runs — create a new run
const CreateRunRequest = z.object({
  prompt: z.string().min(1),
  repoId: z.string().uuid().optional(),
  attachments: z.array(z.object({
    kind: z.enum(['image', 'pdf', 'text']),
    content: z.string(),
    mimeType: z.string(),
  })).optional(),
  iterationBudget: z.number().int().positive().max(5000).optional(),
  tokenBudgetUsd: z.number().positive().optional(),
  parentSessionId: z.string().uuid().optional(),
});
const CreateRunResponse = z.object({
  sessionId: z.string().uuid(),
  runUrl: z.string().url(),
  eventsUrl: z.string().url(),
});

// GET /agent/runs/:id — snapshot
const GetRunResponse = z.object({
  session: z.object({/* serialized agent_sessions row + computed state */}),
  messages: z.array(z.object({/* serialized messages */})),
  childTasks: z.array(z.object({/* serialized tasks */})),
});

// GET /agent/runs/:id/events?after=<seq> — SSE stream
//   Content-Type: text/event-stream
//   Each event: `id: <sequence>\nevent: <kind>\ndata: <json>\n\n`
//   Reconnect with ?after=<lastSequence> to replay durable events then live-tail.

// POST /agent/runs/:id/messages — inject follow-up
const PostMessageRequest = z.object({ content: z.string().min(1), attachments: z.array(/* ... */).optional() });
const PostMessageResponse = z.object({ messageId: z.string().uuid() });

// POST /agent/runs/:id/cancel — request cancellation
const CancelRunResponse = z.object({ ok: z.literal(true) });

// POST /agent/runs/:id/resume — manual recovery after sandbox-unrecoverable
const ResumeRunResponse = z.object({ ok: z.literal(true) });

// GET /agent/runs?actor=&status=&limit=&cursor= — list
// Org admin can list all org runs; member sees own only.

// Schedules
// POST   /schedules
// GET    /schedules
// GET    /schedules/:id
// PATCH  /schedules/:id
// DELETE /schedules/:id
// POST   /schedules/:id/run-now

// Service accounts
// POST   /service-accounts
// GET    /service-accounts
// POST   /service-accounts/:id/rotate-key
// DELETE /service-accounts/:id

// Memory
// GET    /memory/user
// GET    /memory/org
// POST   /memory  (body: { target, content }) — direct write, requires permission
// DELETE /memory/:id

// Drafts (M3+)
// GET    /memory-drafts?status=pending
// POST   /memory-drafts/:id/promote
// POST   /memory-drafts/:id/reject

// Skills
// GET    /skills?scope=org|user|repo
// GET    /skills/:name
// POST   /skills/sync — trigger discovery refresh

// Webhooks (host platform → us)
// POST /internal/cron/tick           (header: X-Zuno-Internal-Token)
// POST /internal/webhooks/github     (signed by GitHub App secret)
// POST /internal/webhooks/slack      (Chat SDK adapter)
```

### 5.3 SSE event format

```
id: 42
event: agent.tool.called
data: {"toolCallId":"...","tool":"bash","argsSummary":"npm test"}

id: 43
event: agent.tool.completed
data: {"toolCallId":"...","status":"ok","summary":"3 tests passed"}
```

Client reconnects: `GET /agent/runs/<id>/events?after=43` → replays durable events 44+ then live-tails.

---

## 6. Typed event taxonomy

```typescript
// packages/shared/src/events.ts

export type AgentEvent =
  | { kind: 'agent.run.created';            payload: { actor: Actor; promptPreview: string; parentSessionId?: SessionId } }
  | { kind: 'agent.turn.started';           payload: { turnIndex: number } }
  | { kind: 'agent.message.token';          payload: { turnIndex: number; delta: string } }
  | { kind: 'agent.message.completed';      payload: { messageId: MessageId; role: 'assistant'; contentSummary: string } }
  | { kind: 'agent.tool.called';            payload: { toolCallId: string; tool: string; argsSummary: string } }
  | { kind: 'agent.tool.completed';         payload: { toolCallId: string; status: 'ok' | 'error'; summary: string } }
  | { kind: 'agent.subagent.dispatched';    payload: { childSessionId: SessionId; brief: string } }
  | { kind: 'agent.subagent.completed';     payload: { childSessionId: SessionId; status: 'ok' | 'failed'; artifactPath: string | null; oneLineNote: string } }
  | { kind: 'agent.plan.updated';           payload: { planPath: string; checkboxesDone: number; checkboxesTotal: number } }
  | { kind: 'agent.run.waiting_on_children';payload: { childSessionIds: SessionId[] } }
  | { kind: 'agent.run.warning';            payload: { reason: string; retryEligible: boolean } }
  | { kind: 'agent.run.cost_update';        payload: { totalUsd: number; tokensIn: number; tokensOut: number; sandboxSeconds: number } }
  | { kind: 'agent.run.completed';          payload: { finalMessageId: MessageId; artifacts: string[] } }
  | { kind: 'agent.run.failed';             payload: { reason: FailureReason; retryEligible: boolean } };

export type FailureReason =
  | 'budget_exhausted'
  | 'sandbox_unrecoverable'
  | 'auth_revoked'
  | 'auth_rotation_pending'
  | 'context_overflow_unrecoverable'
  | 'cancelled_by_user'
  | 'cancelled_by_admin'
  | 'unknown';
```

Each event written to the `events` table with `sequence` assigned monotonically per `session_id` via a row-level lock or per-session sequence generator.

---

## 7. Deployment topology

### 7.1 Hosted SaaS (Zuno-managed)

```
                ┌────────────┐
                │  Cloudfront│
                │   / Vercel │
                │   Edge     │
                └─────┬──────┘
                      │ HTTPS
            ┌─────────┴──────────────────┐
            ▼                            ▼
   ┌────────────────┐            ┌────────────────┐
   │ apps/web       │            │ apps/api-      │
   │ (Next.js)      │            │ gateway (Hono) │  ◄── handles REST + SSE
   └────────────────┘            └────────┬───────┘
                                          │
                              ┌───────────┼───────────┐
                              ▼           ▼           ▼
                      ┌─────────────┐ ┌────────┐ ┌──────────┐
                      │ Postgres    │ │Sandbox │ │ Langfuse │
                      │ (Neon/RDS)  │ │ Vendor │ │ self-host│
                      └─────────────┘ └────────┘ └──────────┘

   ┌──────────────────────┐         ┌─────────────────────┐
   │ apps/chat-bot        │         │ Worker process(es)  │
   │ (Vercel/Cloudflare)  │         │ pick up pending     │
   │ Chat SDK adapters    │         │ tasks; emit events  │
   └──────────────────────┘         └─────────────────────┘
```

- **Web app** deployed to Vercel (Next.js).
- **API gateway** deployable as a Vercel Function, Cloudflare Worker, or AWS-hosted Hono service. M2: pick one. Stateless, scales horizontally.
- **Workers — M1 ships container mode.** A long-running Node process inside `apps/api-gateway` polls `tasks` and `agent_sessions` for ready work and runs the agent loop in-process. Heartbeat reaper detects stale sessions. Camp B durability means crash recovery just re-enqueues from the durable row.
- **Serverless mode is preserved as a design constraint, not an M1 deployment.** The agent loop is stateless per turn (load → run one turn → persist → enqueue resume) so a future serverless deployment is a wiring change in `apps/api-gateway`, not a harness rewrite. M2 ships serverless if a customer needs it.
- **Postgres**: managed (Neon, Supabase, or RDS). pgvector extension for memory plugins (M3+).
- **Langfuse**: self-hosted Docker stack (Postgres + ClickHouse + Langfuse server).
- **Sandbox**: vendor-managed (Daytona/Sprites) or self-hosted Firecracker on EKS/GCE. Picked at provider-selection.
- **Object storage**: S3/R2 for archived events, large artifacts (planned M3).

### 7.2 Customer self-hosted

```
           ┌──────────────┐
           │ docker-      │
           │ compose up   │
           └──────┬───────┘
                  │
   ┌──────────────┼──────────────┬───────────┬──────────┐
   ▼              ▼              ▼           ▼          ▼
 web            api-gateway   postgres   langfuse    chat-bot
 (port 3000)    (port 8080)   (5432)     (3001)      (3002)
                     │
                     └──► sandbox (local-docker by default)
```

Single `docker-compose.yml` brings up Web + API + Postgres + Langfuse + Chat bot. Sandbox defaults to `local-docker`. Self-hosters can swap in a remote sandbox vendor by configuring env. Helm chart in `infra/self-host/` for K8s.

### 7.3 Customer dedicated cloud

Same images as hosted SaaS, deployed to the customer's VPC/account. Auth federates to customer's IdP via Better Auth's OIDC plugin (or OIDC to a customer-deployed Authentik/Zitadel). Billing, observability remain customer-owned.

### 7.4 Configuration matrix (env-driven)

| Variable                       | Purpose                             | Required for             |
|--------------------------------|-------------------------------------|---------------------------|
| `DATABASE_URL`                 | Postgres connection                 | All deployments           |
| `BETTER_AUTH_SECRET`           | Session signing                     | All                       |
| `BETTER_AUTH_URL`              | Public base URL                     | All                       |
| `LANGFUSE_HOST` / `_KEY`       | Observability endpoint              | All                       |
| `MODEL_PROVIDER`               | `anthropic` / `bedrock` / `gateway` | All                       |
| `MODEL_API_KEY`                | Provider key                        | All                       |
| `SANDBOX_KIND`                 | `local-docker` / `daytona` / `sprites` | All                    |
| `SANDBOX_*`                    | Vendor-specific                     | Per chosen sandbox        |
| `GITHUB_APP_*`                 | App ID, private key, webhook secret | M2+ for repo access       |
| `CHAT_BOT_*`                   | Chat SDK adapter creds (Slack, etc.)| Chat surfaces             |
| `CRON_INTERNAL_TOKEN`          | Verifies host-platform tick calls   | Scheduled runs            |

---

## 8. CI / lint / boundary configuration

### 8.1 `eslint.config.ts` layering

```typescript
// eslint.config.ts (root)
import vercelStyleGuide from '@vercel/style-guide/eslint/typescript';
import strictTypeChecked from 'typescript-eslint/strict-type-checked';
import boundaries from 'eslint-plugin-boundaries';
import zunoBoundaries from '@zuno/boundary-rules';

export default [
  ...vercelStyleGuide,
  ...strictTypeChecked,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    plugins: { boundaries, zuno: zunoBoundaries },
    settings: {
      'boundaries/elements': [
        { type: 'shared',        pattern: 'packages/shared/**' },
        { type: 'agent-loop',    pattern: 'packages/agent-loop/**' },
        { type: 'plugin-iface',  pattern: 'packages/{storage,sandbox,memory,skills}/src/interface/**' },
        { type: 'plugin-impl',   pattern: 'packages/{storage,sandbox,memory,skills}/src/impl/**' },
        { type: 'concrete',      pattern: 'packages/{auth,observability}/**' },
        { type: 'app',           pattern: 'apps/**' },
      ],
    },
    rules: {
      'boundaries/element-types': ['error', {
        default: 'disallow',
        rules: [
          { from: 'shared',       allow: [] },
          { from: 'agent-loop',   allow: ['shared', 'plugin-iface'] },   // KEY RULE
          { from: 'plugin-iface', allow: ['shared'] },
          { from: 'plugin-impl',  allow: ['shared', 'plugin-iface'] },
          { from: 'concrete',     allow: ['shared'] },                   // concrete modules don't depend on plugins
          { from: 'app',          allow: ['shared', 'plugin-iface', 'plugin-impl', 'concrete', 'agent-loop'] },
        ],
      }],
      'zuno/no-cross-plugin-impl-import': 'error',          // plugin-impl can't import another plugin-impl
      'zuno/only-memory-plugin-registers-tools': 'error',   // only @zuno/memory may export toolDefinitions
    },
  },
];
```

### 8.2 LOC budget (`tools/loc-budget.ts`)

```typescript
const BUDGETS: Record<string, number> = {
  'packages/agent-loop/src/loop.ts': 500,
  'packages/agent-loop': 2000,
};
```

CI step runs the script; if any budgeted path exceeds, exit 1.

### 8.3 GitHub Actions

`.github/workflows/ci.yml`:

```yaml
name: ci
on: [push, pull_request]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: pnpm install --frozen-lockfile
      - run: pnpm turbo run typecheck
      - run: pnpm turbo run lint
      - run: pnpm tsx tools/loc-budget.ts
      - run: pnpm turbo run test
```

### 8.4 `tsconfig.base.json`

```jsonc
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "resolveJsonModule": true,
    "skipLibCheck": true
  }
}
```

---

## 9. Milestone plan (M1 → M4)

Each milestone has explicit scope (in/out), definition-of-done, and a trigger condition for advancing. Per `feedback_no_v15_punts.md`, no item is "v1.5 maybe" — every deferred item belongs to a numbered milestone or is cut.

### M1 — Tracer bullet (3-4 weeks)

**Goal:** prove the loop works end-to-end on one engineer's coding task. Single-tenant, single-user, hardcoded credentials, CLI surface only.

**In scope:**

- `@zuno/shared`: branded types, Result helpers, base Zod schemas, ID generators (UUIDv7), `Tool`/`Skill`/`AgentEvent` type contracts.
- `@zuno/agent-loop`: agent loop ≤500 LOC; seven built-in tools (`read`, `write`, `edit`, `bash`, `fetch`, `glob`, `load_skill`); message persistence; compaction (trigger only, not full splitter); iteration + token budget enforcement; jittered-backoff retry helper; ~5-reason `ModelError` classifier. Uses Vercel AI SDK directly via `@ai-sdk/anthropic`.
- `@zuno/storage`: Postgres impl for `agent_sessions`, `messages`, `tasks`, `events` (subset). LISTEN/NOTIFY-backed `subscribeEvents`. Heartbeat reaper. drizzle-kit migrations.
- `@zuno/sandbox-local-docker`: Docker-based working copies. Single repo mounted.
- `@zuno/skills`: filesystem repository + frontmatter validation + threat scanning + `/skill:name` resolver.
- `@zuno/memory`: stub `MemoryProvider` returning an empty system-prompt block and registering no tools (Layer 1/2 lands in M2).
- `@zuno/auth`: minimal v0 — single hardcoded user + org, no real Better Auth integration yet (full integration in M2 alongside multi-tenancy). Service-account API-key check for the internal cron endpoint.
- `@zuno/observability`: Langfuse instrumentation on every LLM and tool call.
- `apps/api-gateway`: Hono service. Container worker mode: long-running Node process polls `tasks` + `agent_sessions`. Hosts `POST /agent/runs`, `GET /agent/runs/:id`, `GET /agent/runs/:id/events` (SSE helper inline), internal worker poll loop, heartbeat reaper.
- `apps/cli`: `zuno run "<task>"`, `zuno follow <id>`, `zuno runs list`.
- **4 bundled skills (M1): `git`, `npm`, `journal-this`, `memory`.** `dispatch-plan` is M2 alongside `delegate_task`.
- `docker-compose.yml` for local dev: Postgres + Langfuse.
- CI gates: typecheck + lint (incl. boundaries + custom rules) + LOC budget + tests.

**Explicitly out of scope:**

- Sub-agents (no `delegate_task`). `dispatch-plan` skill writes a plan but does not actually fan out.
- Memory persistence beyond messages.
- Multi-tenancy, GitHub App, repo access checks.
- Daytona/Sprites adapters.
- Slack, web app.
- Drafts, schedules, webhooks.
- Multimodal input.
- Budget enforcement at org level (per-task only).

**Definition of done:**

1. Engineer runs `zuno run "fix the failing test in foo_test.py"` from CLI against a local Docker sandbox with a real repo.
2. Agent makes a branch, edits code, runs `npm test`, iterates, commits.
3. Run takes 30+ minutes uninterrupted; traces visible in Langfuse with token cost.
4. Worker process killed mid-run; reaper picks up; agent resumes from `session_id`; task completes.
5. Iteration budget exhausted on a deliberate runaway test produces clean grace-turn summary and `agent.run.failed { reason: 'budget_exhausted' }`.
6. CI green: type-check, ESLint, LOC budget for agent-loop ≤ 500 / package ≤ 2000, all tests pass.

**Trigger for M2:** DoD met; one week of internal dogfooding shows zero P0 issues; Hermes-pattern session compaction trigger fires correctly on a long synthetic run.

---

### M2 — Pilot team production (4-5 weeks)

**Goal:** ship to the launch team (5-10 engineers at Somethings) on Slack with hours-long capability.

**In scope (additive):**

- **Sub-agents:** `delegate_task` tool with full Hermes guardrails — depth=1, concurrency=3, fresh context, blocked tools, `{status, artifact_path, one_line_note}` return contract. Yielding pattern: parent worker releases on `delegate_task`; re-enqueues when children terminal.
- **`dispatch-plan` skill** ships here, paired with `delegate_task`. (Cut from M1 — the planning-only-no-fan-out version was a half-feature.)
- **Sandbox vendor:** `@zuno/sandbox-daytona`. Shipped 2026-04-27; all 17 `@zuno/sandbox/conformance` specs pass against the real Daytona Cloud API. Per-org warm base + per-session snapshot are deferred optimizations (current adapter is `from-image` per call; P95 working-copy create is ~4.3s, well under the 15s hard-fail threshold). See `docs/sandbox-daytona-fitness.md` for the full measurement set + decision.
- **No GitHub App as a platform integration.** Cloning, pushing, and bot-identity commits are `bash` operations the agent runs. Credentials flow into the sandbox container as env vars, sourced from a generic per-org `org_secrets` store (#47). Same mechanism handles GitHub PATs, GitLab tokens, Bitbucket app passwords, npm registry tokens, AWS keys — anything the agent's `bash` calls need. The `@zuno/auth.canAccessRepo` function is deleted; permission enforcement is the git host's job. If a customer wants short-lived GitHub-App-minted tokens specifically, they ship a customer-side skill that uses bash + curl + jwt to mint them — the platform doesn't know GitHub exists.
- **Auth (full Better Auth, multi-tenant):** organization plugin, **OIDC-only sso plugin** (SAML/SCIM customers federate via Authentik or Zitadel — same Better Auth code path, customer-side IdP), api-key plugin (service accounts). Real `users`, `organizations`, `members` tables.
- **Memory Layer 1 (user prefs):** Hermes-pattern frozen-snapshot at session start, char-bounded, `memory` tool with `add | replace | remove | read | target=user|org`. Threat scanning.
- **Memory Layer 2a (org curated):** admin-written entries, always-loaded.
- **Slack via Vercel Chat SDK:** `apps/chat-bot` deployment, `@zuno/chat-bot-glue` package mapping events to threads. JSX cards for plan view. `dedupeTtlMs` tuned for hours-long sessions. `chat_thread_session_map` table.
- **Web chat — fork the official Vercel AI Chatbot template** (`vercel/ai-chatbot`) and adapt to our REST + SSE event stream. Don't build chat UI from scratch. The template ships with Next.js + AI SDK UI + AI Elements + Drizzle (matches our stack) and gives us streaming chat, message history, file attachments, auth scaffolding, and dark mode out of the box. Adapt its data model to read our `messages` table (already AI-SDK `UIMessage` shape — should be near-zero conversion). Lift the chat surface; replace its built-in agent with our `POST /agent/runs` + SSE consumption.
- **Web app dashboard pages added on top of the forked chat shell:** runs list, run detail (timeline of events), plan view.
- **Org rules** as always-loaded skill.
- **Multimodal:** image/PDF parts in messages; harness `read` tool extends to attachments; chat surface adapters convert.
- **Schedules:** `schedules` table, `manage-schedules-self-hosted` skill, internal `/internal/cron/tick` endpoint. Service-account-only identity. Auto-pause after 3 fails. Output destinations.
- **Compaction full implementation:** auto-compact at 75% threshold + session split via `parent_session_id` chains at hard limits.
- **Model provider matrix — Anthropic direct, Anthropic-on-Vertex, Gemini-on-Vertex, OpenAI.** Each ships as a sibling factory to `createAnthropicModel` in `@zuno/agent-loop/src/model.ts` using the corresponding Vercel AI SDK adapter (`@ai-sdk/anthropic`, `@ai-sdk/google-vertex` with `anthropic.*` and `gemini.*` model IDs, `@ai-sdk/openai`). All return `LanguageModelV1` so the agent loop is provider-agnostic. Why all four:
  - **Anthropic direct** — primary; lowest latency, fastest model availability
  - **Anthropic-on-Vertex (Claude via Vertex)** — for customers with GCP commits, GCP-only data residency, or GCP-routed BAA preference
  - **Gemini-on-Vertex** — alternative for testing and for cost-sensitive customers; meaningful price/perf delta vs Claude
  - **OpenAI** — for customers standardized on OpenAI; also useful as a sanity-check second-opinion in dev
  
  Configuration: `MODEL_PROVIDER=anthropic|anthropic-vertex|gemini-vertex|openai` + provider-specific creds (each documented in `docs/integrations/`). Compile-time selection per deployment; multi-provider routing per-task is still M3+. Vercel AI Gateway as a unified-provider front-end is also M3+ — once we have routing, it becomes the obvious place to plug it in.
- **Deployment guides — `docs/deploy/`** with one `.md` per target: `vercel.md`, `cloudflare.md`, `aws.md`, `self-host.md`. Each covers: required env vars, infra dependencies (Postgres, sandbox vendor, Langfuse), wiring/secrets, gotchas (e.g., Cloudflare Workers' lack of long-running workers means the cron has to come from Cron Triggers; serverless deployments need the agent loop's yielding pattern, etc.). These earn their place because the open-source positioning is hollow without them.
- **Third-party setup guides — `docs/integrations/`** with one `.md` per integration: `anthropic.md`, `anthropic-vertex.md`, `gemini-vertex.md`, `openai.md`, `daytona.md`, `better-auth.md`, `slack.md`, `langfuse.md`, `secrets.md` (covers the generic org-secrets mechanism + how to set GH_TOKEN / GIT_AUTHOR_EMAIL / etc. for private-repo work). Each covers: account creation, env vars, scopes/permissions, common errors. Rule: any new third-party we adopt at any milestone gets a setup doc as part of that milestone, not as cleanup later. (The GitHub-App-specific guide that was previously planned is removed: GitHub App is no longer a platform integration; the secrets guide covers the generic credential model.)
- **BAA confirmed** for every third-party in the request path: Anthropic (or Vertex), sandbox vendor, AWS infra. Documented in `docs/COMPLIANCE.md`.

**Out of scope:**

- Drafts queue (Layer 2b).
- Inbound webhooks (PR triggers).
- Approval flows.
- Org-level budget enforcement (still per-task only).
- Other Chat SDK platforms (Teams, Discord) — adapter swaps deferred.
- Skill marketplace.
- Multi-provider routing per-task (Anthropic ↔ Vertex switching mid-conversation) — compile-time selection only in M2.

**Definition of done:**

1. 5+ engineers on the launch team use the agent daily for 2 weeks via Slack.
2. NPS ≥ 6 from the cohort.
3. Zero P0 incidents in those 2 weeks.
4. At least one task running >2 hours completes successfully across a worker restart.
5. At least three sub-agent dispatches per day on average across the cohort.
6. Provider BAA confirmations attached as artifacts.
7. Web chat (forked from `vercel/ai-chatbot`) usable for live observation of an in-progress run AND for starting new runs.
8. All four model providers (Anthropic direct, Anthropic-on-Vertex, Gemini-on-Vertex, OpenAI) wired and smoke-tested with the M1 fix-failing-test scenario; results captured in `docs/integrations/` per provider.
9. `docs/deploy/` covers Vercel, Cloudflare, AWS, and self-host paths — each verified by following the doc on a clean machine.
10. `docs/integrations/` exists for every third-party adopted by M2.

**Trigger for M3:** DoD met + capacity-plan to scale to 50+ users + multiple internal teams asking to onboard.

---

### M3 — Multi-tenant production + governance (4-6 weeks)

**Goal:** ship to all internal teams across Somethings + onboard 1-2 external customer orgs.

**In scope (additive):**

- **Multi-tenant hardening:** org isolation tested end-to-end (no cross-org reads of any resource), per-org sandbox quotas, audit log table.
- **Drafts queue (Layer 2b):** at session end, agent can write to `org_memory_drafts`. Weekly digest UI for org admins. Promote/reject endpoints. Fitness tracking (`hit_count`, `last_used_at`) on active entries; decay job retires unused.
- **Inbound webhooks:** GitHub App webhook → `triggers` table → `POST /agent/runs` with service-account auth. M3 covers `pull_request.opened` and `issue_comment.created`.
- **Approval flows:** dangerous tool calls (deletes, deploys, prod writes) blocked behind explicit approval — Slack interactive button or web UI confirm. Per-org policy.
- **Org-level budget enforcement (v2 of cost):** `budgets` table, gateway-level enforcement helper querying Langfuse for spend, policies (`block_new` / `terminate_all` / `warn_only`). 80%/100% notifications.
- **SaaS billing layer (separate, optional):** Langfuse → Stripe usage records ETL service in `apps/billing`.
- **Additional Chat SDK adapters:** Teams + Discord (one-line additions; smoke test against Chat SDK conformance).
- **More Memory plugins:** `@zuno/memory-mem0` and `@zuno/memory-honcho` published as optional providers (single-slot, customer-installable).
- **Skill auth boundary policy decided** + enforced: who can write to org-active-skills directly vs go through draft queue.
- **Schedule manager skills for hosted platforms:** `manage-schedules-vercel`, `manage-schedules-eventbridge`, `manage-schedules-cloudflare` published.
- **Cost dashboard** in web app (live spend, historical trends, per-user/per-skill breakdown).
- **First external customer onboarded** (could be one of Somethings' partners or an early-access customer).

**Out of scope:**

- Layer 2c graph memory (Graphiti).
- Skill marketplace with revenue share.
- Custom durable execution engine swap (still Postgres-based unless a customer asks).

**Definition of done:**

1. 50+ active users across at least 3 orgs.
2. P99 `POST /agent/runs` < 500ms.
3. Drafts queue reviewed weekly by at least one org's admin; ≥10 drafts promoted to active across all orgs.
4. Approval flow used at least 5 times in production with no false-block on non-dangerous calls and no false-allow on dangerous calls.
5. Org-level budget enforcement triggers correctly in a test with synthetic spend.
6. SaaS billing produces a Stripe invoice for at least one paying customer.
7. Audit log demonstrably answers "who promoted skill X / edited org memory Y / created schedule Z" within seconds.
8. BAA confirmed for first external customer.

**Trigger for M4:** DoD met + observed customer demand for self-improvement (drafts queue active, customers asking for more autonomy in skill creation).

---

### M4 — Self-improving capabilities (research track, 6-8 weeks)

**Goal:** turn on the curated self-improvement loop with measurable quality signal.

**In scope (additive):**

- **Active drafts pipeline with curation tooling:** improved draft authoring prompts, classification (skill vs fact vs rule), confidence scoring, batched review UX with diff visualization.
- **Skill fitness tracking** — every skill load and use logged; success metric defined per skill type (PR merged, test passed, user accepted). Skills with low fitness decay automatically.
- **Episodic recall plugin (Layer 2d):** session summaries + embeddings stored in pgvector. At session start, retrieve top-3 similar past summaries and inject into context.
- **Optional: Graphiti integration (Layer 2c):** evaluate as a separate provider for evolving org facts (auth library, service ownership). Decision gate at end of M4 on whether to ship.
- **Skill marketplace surface (read-only):** customers can publish skills to a registry; other customers can install. NO revenue share yet.
- **Public TS SDK:** `@zuno/sdk` published to npm with examples for embedding the agent in third-party apps.

**Out of scope:**

- Fully autonomous skill writing without human review (the published research is clear it doesn't work; we don't ship it).
- Multi-agent cross-org collaboration.
- Image/audio/video generation.

**Definition of done:**

1. Measurable improvement in task success rate from baseline (pre-M4) — target +10pp on a fixed evaluation suite.
2. Org curated skill library grows by ≥5 entries per month per active org.
3. Episodic recall demonstrably surfaces relevant prior sessions on ≥30% of runs that have history.
4. Public SDK has ≥1 external integrator using it.
5. Decision recorded on Graphiti (ship or defer further).

**Trigger after M4:** continuous improvement; consider a v2-line of work (multi-agent coordination, cross-org skill sharing with revenue share, etc.) only if M4 customer signal supports it.

---

## 10. File-tree skeleton (M1)

```
zuno/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
├── eslint.config.ts
├── .github/workflows/ci.yml
├── packages/
│   ├── shared/
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── ids.ts                # branded ID types + generators
│   │   │   ├── result.ts             # neverthrow re-exports + helpers
│   │   │   ├── zod-base.ts           # base Zod schemas
│   │   │   ├── events.ts             # AgentEvent discriminated union
│   │   │   ├── tool.ts               # Tool, ToolContext types
│   │   │   └── index.ts
│   │   └── tsconfig.json
│   ├── agent-loop/
│   │   ├── package.json
│   │   ├── src/
│   │   │   ├── loop.ts               # ≤500 LOC — the run-one-turn function
│   │   │   ├── built-in-tools.ts     # read/write/edit/bash/fetch/glob/load_skill schemas + delegators
│   │   │   ├── compaction.ts         # 75% threshold detector + summarizer call
│   │   │   ├── classifier.ts         # ~5-reason ModelError classifier
│   │   │   ├── retry.ts              # jittered backoff helper
│   │   │   ├── budget.ts             # iteration + token budget tracking
│   │   │   ├── deps.ts               # AgentLoopDeps interface (the four plugins)
│   │   │   └── index.ts
│   │   └── tsconfig.json
│   ├── storage/
│   │   ├── package.json
│   │   ├── migrations/
│   │   │   ├── 0001_init.sql
│   │   │   └── ...
│   │   ├── src/
│   │   │   ├── interface/index.ts    # Storage interface
│   │   │   ├── impl/
│   │   │   │   ├── postgres.ts
│   │   │   │   └── mappers.ts        # row ↔ domain
│   │   │   └── conformance/
│   │   │       └── index.ts          # runStorageConformance(factory)
│   │   └── tsconfig.json
│   ├── sandbox/
│   │   ├── package.json
│   │   └── src/
│   │       ├── interface/index.ts
│   │       └── conformance/index.ts
│   ├── sandbox-local-docker/
│   │   ├── package.json
│   │   └── src/index.ts
│   ├── memory/
│   │   ├── package.json
│   │   └── src/
│   │       ├── interface/index.ts
│   │       ├── impl/builtin.ts
│   │       └── threat-patterns.ts
│   ├── skills/
│   │   ├── package.json
│   │   └── src/
│   │       ├── interface/index.ts
│   │       ├── impl/fs-repository.ts
│   │       └── frontmatter.ts
│   ├── auth/                          # concrete module (no interface dir)
│   │   ├── package.json
│   │   └── src/
│   │       ├── index.ts               # public functions: authenticate, authorize, ...
│   │       ├── better-auth.ts         # Better Auth wiring
│   │       └── service-accounts.ts    # (no github-app.ts; harness doesn't know repos)
│   ├── observability/                 # concrete module (no interface dir)
│   │   ├── package.json
│   │   └── src/index.ts              # Langfuse instrumentation helpers
│   └── tooling/
│       ├── eslint-config/
│       ├── tsconfig/
│       └── boundary-rules/
├── apps/
│   ├── api-gateway/
│   │   ├── package.json
│   │   └── src/
│   │       ├── server.ts             # Hono app
│   │       ├── routes/
│   │       │   ├── runs.ts
│   │       │   ├── memory.ts
│   │       │   ├── schedules.ts
│   │       │   └── internal.ts
│   │       ├── worker.ts             # task pickup + reaper loops
│   │       └── compose.ts            # wires plugins to AgentLoop
│   └── cli/
│       ├── package.json
│       └── src/index.ts
├── skills/
│   ├── git/SKILL.md
│   ├── npm/SKILL.md
│   ├── journal-this/SKILL.md
│   └── memory/SKILL.md
├── infra/
│   └── docker-compose.yml
└── tools/
    └── loc-budget.ts
```

M2 adds `apps/web/`, `apps/chat-bot/`, `packages/chat-bot-glue/`, `packages/sandbox-daytona/` or `packages/sandbox-sprites/`, `skills/dispatch-plan/`, `skills/manage-schedules-self-hosted/`, `skills/mcp-runner/`.

M3 adds `apps/billing/`, `packages/memory-mem0/`, `packages/memory-honcho/`.

---

## 11. Open items deferred to provider-selection phase

These are NOT architecture questions; they are procurement/contracting questions to resolve after M1 ships and before M2 commits.

- **Sandbox vendor pick:** Daytona vs Sprites vs self-hosted Firecracker. Criteria: per-customer BAA availability, snapshot speed, pricing at our scale, self-hostable path for OSS deployers.
- **Primary model provider pick:** Anthropic direct vs Bedrock vs Vercel AI Gateway. Criteria: per-customer BAA availability, latency, prompt caching maturity, cost.
- **Hosted-SaaS billing entity:** Stripe is the obvious answer; confirm during M3.
- **Chat platform priority order beyond Slack:** Teams vs Discord vs Linear vs Telegram. Driven by customer demand, not engineering.

---

## 12. Things explicitly NOT in this tech spec (and why)

- **Specific model versions / IDs.** They change weekly; configured per-deployment via env vars. The harness does not hardcode "claude-sonnet-4-X" anywhere except in a default config that can be overridden.
- **Specific Daytona/Sprites API call shapes.** Encapsulated behind the `Sandbox` interface; adapter implementation is M2 work.
- **Frontend component breakdown for the web app.** Web app uses AI Elements; specific page structure flows from UX work in M2.
- **Stripe integration code.** Defer to M3.
- **Per-skill instructions.** Skills are markdown shipped in `skills/`; their content is user-facing prose, not engineering spec.
- **Performance benchmarks.** Set targets in M3 once we have real usage data; premature now.

---

## Document state

This is the v0.1 draft. It will be revised with:
- Concrete adapter API shapes once the sandbox vendor is picked.
- Migration ordering and rollback procedures once M1 schema is exercised.
- P99 latency and reliability targets once M3 telemetry exists.
- Final eslint plugin and LOC-budget script details once they're written.

Update this document in-place; do not branch versions. Significant changes get a brief `## Changelog` entry at the top.
