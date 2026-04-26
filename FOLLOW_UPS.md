# Follow-ups

Deferred work surfaced during M1 implementation. Each entry has a clear trigger condition; nothing here is a "v1.5 maybe" — items either earn a milestone slot when their trigger fires or get cut.

## Threat-patterns dedup to @zuno/shared

`packages/skills/src/threat-patterns.ts` mirrors `packages/memory/src/threat-patterns.ts`. Two-consumer duplication is acceptable for M1 (memory is a stub); will start drifting once @zuno/memory's real implementation lands and exercises threat scanning at write time.

**Trigger:** M2 memory implementation.
**Action:** Move both files to `packages/shared/src/threat-patterns.ts`. Single source of truth; both consumers import from `@zuno/shared`. Add a single test matrix in `@zuno/shared` so pattern-set drift can't happen.

## Per-package Vitest projects + explicit Turbo cache inputs

Per-package vitest configs are in place (`packages/skills`, `packages/agent-loop`, `packages/storage`). Working fine at three packages; turbo task `test` has `inputs: src/**/*.ts + vitest.config.ts + tsconfig.json + package.json` so caching is correct.

**Trigger:** ≥10 packages with test files OR cache misses become noisy in CI.
**Action:** Move to Vitest's `projects` config or further tighten turbo `inputs` per package (e.g., separate inputs for unit vs. integration suites).

## AI SDK v5 migration

Pinned to `ai@4.3.19` and `@ai-sdk/anthropic@1.2.12`. AI SDK v5 has breaking changes — `CoreMessage` → `ModelMessage` rename, structured-output API, tool-call shape. Migrating mid-feature work risks churn. Land as one focused commit before M2 begins.

**Trigger:** M1 DoD complete on v4.
**Action:** Single PR — bump `ai` and `@ai-sdk/anthropic`, audit `streamText`/`generateText` call sites, replace `CoreMessage` with `ModelMessage` (use `convertToModelMessages` where useChat-shape input meets server-shape consumption), update the hand-rolled `LanguageModelV1` mock in `model.test.ts` to v2 shape if it changed.

## Stream-level retry hardening (callModel mid-stream recovery)

`callModel` retries only on synchronous construction errors (AI SDK v4's `streamText` returns sync; HTTP request fires lazily during consumption). Mid-stream rate-limit / disconnect / content-filter-post-tokens propagate to the consumer; the agent loop discards the partial message and retries the turn from scratch. Acceptable for M1 (Camp B + append-only messages); not acceptable if dogfooding shows the discard-and-retry rate is high.

**Trigger:** Dogfooding shows mid-stream errors biting users (lots of `agent.run.warning` events with retry-then-success patterns).
**Action:** Implement buffer-detect-resume — buffer the first chunk, classify any error before any chunks land as retryable, retry the whole streamText call from scratch. Errors after the first chunk lands still propagate (rare; acceptable).

## HTTP cassette tests for AI SDK calls

#04 mocked at the `LanguageModelV1` boundary (hand-rolled factory + `simulateReadableStream`). Catches retry/classifier logic. Doesn't catch HTTP-layer bugs: header serialization, gzip handling, SSE framing, provider-specific edge cases (Anthropic `anthropic-version` header drift, etc.).

**Trigger:** Real provider-side bug surfaces in M1/M2 dogfooding.
**Action:** Add `msw` (or `undici-mock-pool`) as devDep on `@zuno/agent-loop`. Capture real Anthropic SSE responses as cassettes under `packages/agent-loop/test/cassettes/`. Tests in `model.http.test.ts` replay them. CI never hits real provider.

## Decimal precision for cost arithmetic

`token_budget_usd` is stored as Postgres `NUMERIC(10,4)` and coerced to JS `number` at the storage boundary. Acceptable for per-task budget comparisons (one threshold, one comparison). NOT acceptable for cumulative org-level rollups where rounding compounds.

**Trigger:** M3 budget enforcement work begins (Org-level `budgets` table + gateway-level enforcement).
**Action:** Evaluate `decimal.js` or `big.js`. Update mappers to keep cost values in Decimal form on the storage boundary; only coerce to `number` for display. Audit existing call sites for accidental `+` / `*` on `tokenBudgetUsd`.

## Hook config: validator flagging CoreMessage as v6 deprecation

The `posttooluse-validate: ai-sdk` hook flags `CoreMessage` imports as deprecated and recommends `ModelMessage` migration. The hook reads AI SDK v6 docs without checking the project's installed `ai` version. We're on v4; `CoreMessage` is correct. The validation has misfired on every model.ts edit during this conversation.

**Trigger:** Hook config becomes locally configurable.
**Action:** File upstream — the validator should read `pnpm-lock.yaml` (or `package.json`) to detect the installed `ai` major version and adjust its rules accordingly. Until fixed, errors flagged with this exact wording about CoreMessage are safe to ignore on v4 codebases.

## POST /agent/runs workspace provisioning gap

The HTTP route `POST /agent/runs` accepts only `{ prompt, iterationBudget? }`. It does NOT take `repoUrl` / `defaultBranch`, doesn't call `Sandbox.provisionWorkspace` or `Sandbox.createWorkingCopy`, and never sets `working_copy_id` on the created session. The agent loop's `buildToolContext` falls back to the zero-UUID sentinel, which the real Docker sandbox correctly rejects as `not_provisioned`. The live M1 demo bridged this gap manually by pre-creating a session row + working copy out-of-band; that's not viable for real users via CLI → HTTP → agent.

**Trigger:** Start of the first M2 ticket that demands a real CLI → real Anthropic → real Docker → real edited repo path.
**Action:** Extend `CreateRunRequest` with `repoUrl: string` + `defaultBranch?: string`. In the route: upsert the workspace via `Storage.upsertWorkspace`, call `Sandbox.provisionWorkspace`, then `Sandbox.createWorkingCopy` for the new session, persist via `Storage.createWorkingCopy` and update the session's `working_copy_id`. Failure modes (provisioning timeout, image pull failure, repo clone failure) map to `agent.run.failed { reason: 'sandbox_unrecoverable' }`. Add an e2e test gated by `RUN_REAL_E2E=1` that exercises the full happy path against a real base image + a tiny GitHub-hosted fixture repo.

**(Resolved by `98c2aab` — M2 #22.)**

## Better Auth integration nuances surfaced during M2 #27 attempt

Started #27 (Better Auth email/password + organization + api-key) and surfaced several issues that need a focused session to resolve cleanly:

1. **Version skew between `better-auth` and `@better-auth/cli`.** `better-auth@1.6.x` extracted `apiKey` into a separate `@better-auth/api-key` package, but `@better-auth/cli@1.4.22` (latest stable; 1.5/1.6 are beta) still expects everything bundled. Pinning `better-auth@1.4.22` works but means we miss bugfixes in 1.6.x. Need a decision: pin to 1.4.22 stable OR upgrade to the 1.5/1.6 beta CLI. This affects the migration tooling story.
2. **`@better-auth/cli generate` requires a live database.** "Failed to initialize database adapter" when pointed at a stub URL. The schema generation path needs either testcontainers in the dev loop or a different approach (read the SQL out of `better-auth/db/migration` directly via a custom script).
3. **Bridging Better Auth's string `user.id`** (cuid/nanoid generated at runtime) **to our branded `UserId` (UUID)** is a design call. Two paths: (a) make Better Auth use UUIDs by configuring `advanced.database.generateId` to return UUIDs; (b) keep Better Auth's IDs as opaque strings and store them in our domain tables as a separate `auth_user_id` column. Option (a) is cleaner for FK consistency.
4. **Migration ordering.** Better Auth's tables have FKs we want our domain tables to reference (e.g., `agent_sessions.actor_id → users.id`). Today our drizzle migrations don't FK to non-existent tables — when Better Auth's `users` table lands, do we add the FK constraint via a new drizzle migration? Or accept the soft FK indefinitely?
5. **CLI runtime is awkward in the worktree.** Working directory shifted to `packages/auth/` to find `auth.config.ts`; the CLI uses `c12` to load the config, which compiles via `jiti` and has its own module resolution that disagrees with pnpm's hoisting in some cases.

**Trigger:** Resume of M2 #27 in a focused session.
**Action:** Decide (1) pin vs upgrade for Better Auth + CLI; (2) live-DB-required generation strategy (likely: a `tools/generate-better-auth-schema.ts` script that boots testcontainers, runs the CLI via subprocess, extracts the SQL); (3) UUID-id strategy via `advanced.database.generateId`; (4) FK migration plan post-#27. Then implement per `issues/27-better-auth-full.md`.
