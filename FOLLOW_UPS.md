# Follow-ups

Deferred work surfaced during M1 implementation. Each entry has a clear trigger condition; nothing here is a "v1.5 maybe" — items either earn a milestone slot when their trigger fires or get cut.

## Move provider-specific model factories out of `@zuno/agent-loop` (thin-harness audit, M2)

`@zuno/agent-loop/package.json` currently declares dependencies on `@ai-sdk/anthropic`, `@ai-sdk/google-vertex`, and `@ai-sdk/openai`. `src/model.ts` exposes `createAnthropicModel`, `createAnthropicVertexModel`, `createGeminiVertexModel`, and `createOpenAIModel`. The harness package shouldn't ship integrations with specific providers — the agent loop only consumes `LanguageModelV1` (provider-agnostic). Adding a fifth provider currently requires a change to `@zuno/agent-loop`; that's the same integration-creep failure mode the GitHub-App walk-back already corrected. A self-hoster using only Anthropic still pulls Vertex + OpenAI SDK code transitively today.

**Trigger:** Take after #47 lands and before any further provider work or `@zuno/sandbox-daytona` ships.

**Action:** Move the four `create*Model` factories from `packages/agent-loop/src/model.ts` to `apps/api-gateway/src/model-factories.ts` (the composition root). Drop `@ai-sdk/anthropic`, `@ai-sdk/google-vertex`, `@ai-sdk/openai` from `@zuno/agent-loop/package.json` — keep only `@ai-sdk/provider` (types) and `ai` (streamText, etc.). Move them to direct deps of `apps/api-gateway`. Update `compose.ts` to import factories locally. Drop the four `create*Model` exports from `@zuno/agent-loop/src/index.ts`; keep `callModel`, `retryWithBackoff`, `classifyStreamError`, and types. Tests in `model.test.ts` move to `apps/api-gateway/`. Net diff: relocation only, ~zero LOC change. If/when a second app legitimately needs the factories (e.g., a future worker outside the gateway), extract them to a shared `@zuno/model-factories` package — but until that second consumer exists, the composition root is the right home.

## Re-evaluate observability plugin shape if a non-Langfuse customer surfaces

`@zuno/observability` is Langfuse-specific by design (architecture grill explicitly chose concrete-module-with-no-op-fallback over plugin interface; ≥2 real impls weren't justified through M4). The same instinct that caught the GitHub-App integration flags this for periodic review: if a customer asks for OTel / Datadog / Honeycomb, this becomes the next thing to plugin-ify.

**Trigger:** First customer (or strong internal signal) asking for non-Langfuse observability.

**Action:** Introduce `Observability` plugin interface in `@zuno/observability/interface`; current Langfuse impl moves to `@zuno/observability-langfuse`; second impl proves the abstraction. Until then, no work needed — the no-op fallback already handles Langfuse-not-configured deployments cleanly.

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

The original framing of this gap was wrong. It assumed the platform owned cloning + repo concepts and just needed plumbing (`repoUrl`, `defaultBranch`, `gitCloneToken` through Sandbox + Storage). That landed in `98c2aab` (#22 first attempt).

**Walked back mid-M2.** The actual resolution: the harness does not know what git is, what GitHub is, or what any specific third-party is. Cloning is a `bash` operation the agent runs against an empty `/workspace`. Credentials reach the container as opaque env vars from the per-org `org_secrets` store (#47). `@zuno/auth.canAccessRepo` deleted. `Sandbox.ProvisionWorkspaceInput` no longer mentions repos. The api-gateway route accepts only `{ prompt, iterationBudget? }` and provisions an empty container.

**Resolved by:** `98c2aab` (initial implementation, since walked back), the M2 walk-back commit, and `issues/22` (rewritten) + `issues/47-org-secrets-and-env-passthrough.md`.

## Better Auth integration nuances surfaced during M2 #27 attempt

Started #27 (Better Auth email/password + organization + api-key) and surfaced several issues that need a focused session to resolve cleanly:

1. **Version skew between `better-auth` and `@better-auth/cli`.** `better-auth@1.6.x` extracted `apiKey` into a separate `@better-auth/api-key` package, but `@better-auth/cli@1.4.22` (latest stable; 1.5/1.6 are beta) still expects everything bundled. Pinning `better-auth@1.4.22` works but means we miss bugfixes in 1.6.x. Need a decision: pin to 1.4.22 stable OR upgrade to the 1.5/1.6 beta CLI. This affects the migration tooling story.
2. **`@better-auth/cli generate` requires a live database.** "Failed to initialize database adapter" when pointed at a stub URL. The schema generation path needs either testcontainers in the dev loop or a different approach (read the SQL out of `better-auth/db/migration` directly via a custom script).
3. **Bridging Better Auth's string `user.id`** (cuid/nanoid generated at runtime) **to our branded `UserId` (UUID)** is a design call. Two paths: (a) make Better Auth use UUIDs by configuring `advanced.database.generateId` to return UUIDs; (b) keep Better Auth's IDs as opaque strings and store them in our domain tables as a separate `auth_user_id` column. Option (a) is cleaner for FK consistency.
4. **Migration ordering.** Better Auth's tables have FKs we want our domain tables to reference (e.g., `agent_sessions.actor_id → users.id`). Today our drizzle migrations don't FK to non-existent tables — when Better Auth's `users` table lands, do we add the FK constraint via a new drizzle migration? Or accept the soft FK indefinitely?
5. **CLI runtime is awkward in the worktree.** Working directory shifted to `packages/auth/` to find `auth.config.ts`; the CLI uses `c12` to load the config, which compiles via `jiti` and has its own module resolution that disagrees with pnpm's hoisting in some cases.

**Trigger:** Resume of M2 #27 in a focused session.
**Action:** Decide (1) pin vs upgrade for Better Auth + CLI; (2) live-DB-required generation strategy (likely: a `tools/generate-better-auth-schema.ts` script that boots testcontainers, runs the CLI via subprocess, extracts the SQL); (3) UUID-id strategy via `advanced.database.generateId`; (4) FK migration plan post-#27. Then implement per `issues/27-better-auth-full.md`.
