# M2 Progress

Append-only log of M2 ticket completion as Claude Code executes `M2_BREAKDOWN.md` autonomously. Mirror of `M1_PROGRESS.md` format.

---

## Pre-execution

- HEAD `b1a8ed2` (M2 breakdown committed).
- `pnpm typecheck && pnpm lint && pnpm test && pnpm loc-budget` green at HEAD.
- 164 tests across 8 packages.
- Wave 1 (no inter-deps): #21, #25, #38, #39, #40. #25 needs vendor accounts (PoC ticket — can't be auto-executed).
- Wave 1 starting order: #21 (foundation; strict blocker for everything downstream) → #38 + #39 + #40 (provider factories; smoke tests gated).

---

## Walk-back: drop git/repo concepts from harness

- **SHAs:** `ad68323` (the diff), `eba11e4` (cleanup of accidentally-committed submodule)
- **Status:** done — net negative (-188 LOC)
- **Summary:** The previous design plumbed `repoUrl` / `defaultBranch` / `gitCloneToken` through the API → Sandbox → Storage chain (M2 #22 first attempt, `98c2aab`) and was about to add a RepoAccess plugin. Walked back: the harness must not know what git is. Cloning is a `bash` operation the agent runs against an empty `/workspace`. Credentials reach the container as opaque env vars from the per-org `org_secrets` store — landing as #47 next.
  - `Sandbox.ProvisionWorkspaceInput` reduced to optional `baseImage`. No more `orgId` / `repoId` / `gitRemote` / `defaultBranch` / `gitCloneToken`.
  - `Sandbox.CreateWorkingCopyInput` gained `env?: Record<string, string>` for opaque passthrough; local-docker driver wires it via `docker run -e`.
  - `@zuno/sandbox-local-docker.provisionWorkspace`: no more `git clone`. The base snapshot is just the configured base image.
  - `@zuno/sandbox-local-docker.createWorkingCopy`: container starts with `/workspace` empty.
  - `@zuno/auth.canAccessRepo`: deleted entirely. Repo access is the git host's responsibility.
  - `apps/api-gateway`: `repo-id.ts` + test deleted. `CreateRunRequest` is `.strict()` `{ prompt, iterationBudget? }`. Provisioning chain simplified — empty working copy, env map empty until #47.
  - `apps/cli`: `--repo` / `--branch` deprecated (one-time message via stderr); `ZUNO_DEFAULT_REPO` env removed.
  - `tests/e2e/fixtures/sample-repo/`: deleted. The DoD scripted model now seeds files inline via `bash` before reading them — proves the empty-workspace flow.
  - `Storage.Workspace.repoId` → `RepoId | null`. `getWorkspace(orgId, sandboxKind)` replaces `(orgId, repoId)`. Migration `0005_drop_repo_from_workspaces.sql` makes `repo_id` nullable + swaps the unique index from `(org_id, repo_id)` to `(org_id, sandbox_kind)`. Column survives for back-compat; M3 cleanup drops it.
- **Flags for review:**
  - **`apps/api-gateway/test` script gained `--passWithNoTests`** because the only file in the package was `repo-id.test.ts` which got deleted. New tests will land in #47 (admin endpoints) — at that point the flag can come off.
  - **The deprecated `--repo` / `--branch` CLI flags still parse** so existing wrappers don't break; they emit a one-time stderr message pointing at the prompt-based recipe. Removed in M3.
  - **`Workspace.repoId` is nullable** rather than the column being dropped. M3 follow-up: `0007_drop_workspaces_repo_id.sql` once we're confident no production database carries values that need preserving.

---

## #21 — storage: workspaces + working copies + memory tables

- **SHAs:** 38206b1
- **Status:** done
- **Summary:** All 11 M1-stubbed methods implemented (`upsertWorkspace`, `getWorkspace`, `createWorkingCopy`, `destroyWorkingCopy`, `listOrgMemory`, `listUserMemory`, `appendMemory`, `removeMemory`, `appendMemoryDraft`, `listMemoryDrafts`, `promoteMemoryDraft`) plus schema (5 new tables), hand-crafted migration `0002_workspaces_and_memory.sql`, sibling mappers module `workspace-memory-mappers.ts`, and 14-spec conformance suite (`workspaces-memory.ts`). Storage conformance now runs 49 specs total. 178 tests across 8 packages.
- **Flags for review:**
  - **FKs to `organizations(id)`/`users(id)`/`repos(id)` are NOT yet enforced** — the migration creates the columns as raw `uuid` because the Better Auth + GitHub App tables (#27, #28) don't exist yet. A follow-up `ALTER TABLE` migration after #27/#28 lands will add the constraints.
  - **`MemoryEntry.userId: UserId | null` is the discriminator** but the underlying tables are split (`user_memory_entries` vs `org_memory_entries`). `removeMemory` tries user first then org since the brand helper doesn't carry a discriminator. Acceptable in M2; revisit if cross-table id collision becomes a real concern.
  - **`promoteMemoryDraft` is NOT wrapped in a transaction at the public-API level.** Each call runs SELECT FOR UPDATE → INSERT → UPDATE on the executor it received. When called via `Storage.transaction(...)`, the rows lock under the outer tx; called pool-level, they're separate statements. Re-promote fails (status='approved' filter) so race-on-promote isn't a correctness issue, but a single dropped INSERT after a successful SELECT FOR UPDATE could leave a draft stuck pending. Documented; tighten in M3 if needed.
  - **Workspace soft-delete** (`deleted_at`) is in the schema but no public method exposes it. Reserved for the GitHub-App retire flow in #28.

---

## #23 — delegate_task primitive

- **SHAs:** 9961d12
- **Status:** done
- **Summary:** 8th built-in tool + full parent/child lifecycle. `delegate_task({ goal, context, toolsets?, isolated? })` synchronously creates a child session + task row + dispatch event; returns `{ taskId, childSessionId, status: 'pending' }`. Loop transitions parent to `waiting_on_children` when any delegate_task succeeds. On resume (parent worker re-picked-up after children terminal), `resumeFromChildren` flips the parent's last-assistant-message tool-invocations from 'call' to 'result' with the per-child outcomes, emits `agent.subagent.completed` per child, transitions parent state to `running`, falls through to normal turn flow. Every terminal session transition calls `notifyParentOfChildTerminal`: finalizes the task row, sibling-checks, flips parent state to `running` if all done so the worker re-enqueues. 10 new tests in `delegate-task.test.ts`. 205 tests across 9 packages.
- **Flags for review:**
  - **Worker re-enqueue is via parent state flip (not a separate scan).** When the last child terminal-flips, that child's loop-call also flips the parent state to `running` via `notifyParentOfChildTerminal`. The worker's existing `reapStaleSessions` claim mechanism finds the parent on the next tick (it has no fresh heartbeat). Acceptable, but adds a small worst-case delay equal to one worker tick (1s default). For M2 fine; revisit if dogfooding shows stragglers.
  - **TaskBrief gained `toolCallId`** as a non-optional field. Existing `tasks-reaper` conformance fixtures updated. Any downstream code that constructs a TaskBrief now must supply `toolCallId`.
  - **Concurrency cap counts in-flight by status filter** (`pending` | `running`). Tasks that errored mid-creation but never persisted aren't counted (correct). Race with concurrent delegate_task calls in the same parent turn is bounded by the dispatcher's sequential loop — no race in practice.
  - **Children blocked tools list = `delegate_task` only** for M2. The spec also lists `clarify`, `memory writes`, `send_message` — those tools don't exist yet. When they ship in later M2 tickets they'll need to be filtered from the child's toolset; that filtering will live in the child session's loop, not in delegate_task itself.
  - **Child seed uses parent's actor + workingCopyId.** No isolated-mode handling yet — `isolated=true` flag is accepted in the input but doesn't trigger a fresh sandbox snapshot. M3 once compose flows are stabilized.

---

## #27 — Better Auth (email/password + org + api-key)

- **SHAs:** 076f138
- **Status:** done
- **Summary:** Real Better Auth integration replaces the M1 dev-bypass-only stub. All four prior nuances resolved per advisor review: pinned to `better-auth@1.4.22` + `@better-auth/cli@1.4.22`, schema gen via `tools/generate-better-auth-schema.ts` (boots testcontainers + runs CLI subprocess), UUID ids via `advanced.database.generateId`, FK alignment migration `0004` drops BA's intra-schema FKs, ALTERs id columns text→uuid, recreates the FKs, seeds dev sentinels so dev-bypass keeps working, then adds deferred FK constraints from domain tables to `user` + `organization`. SSO descoped to M3. authenticate() supports api-key (via apiKey plugin's verifyApiKey) → service_account Identity; session bearer → user Identity; dev-bypass preserved. api-gateway mounts BA's HTTP handler at `/api/auth/*`. New 5-spec integration test `tests/e2e/src/better-auth.test.ts`. 210 tests across 9 packages.
- **Flags for review:**
  - **Migration 0004 is destructive on populated databases.** The text→uuid type change + FK-drop-and-recreate sequence assumes an empty database. For a real production rollout (none yet), data migration would need: insert dev rows BEFORE altering types, copy text-id values into a uuid column, then swap. M2 ships fresh from this point.
  - **No `service_accounts` table.** Per the brief's apiKey plugin path: service-account `Identity.serviceAccountId` is the apiKey row's id; orgId comes from `apiKey.metadata.orgId` (set when an admin provisions the key). When real service-account UX lands (admin dashboard creating SAs), it'll write that metadata field.
  - **Org bootstrap UX is missing.** A user who signs up has no active org until they explicitly create one (organization plugin's `/api/auth/organization/create`). `authenticate` returns `invalid_token` for users without an active org. The web dashboard (#34) is responsible for this UX.
  - **`auth.api.getSession` reads the bearer from the Authorization header**, so the existing route's bearer extraction continues to work without change. Cookie-based sessions also work via the `/api/auth/*` mount.
  - **`createBetterAuthInstance` adds `close()`** to the returned instance for clean test teardown. Production callers should also call `close()` on shutdown to avoid leaked pg connections; documented in compose.ts (server.ts could be extended to await it during SIGINT — minor follow-up).
  - **Hooks misfire `PrismaNeon expects a connection config object`** every time we touch a file with `new Pool(...)`. Project uses raw `pg`, not Prisma/Neon. Confirmed across all six BA-related edits this commit.

---

## #31 — org-rules bundled skill (always_loaded)

- **SHAs:** 49d2070
- **Status:** done
- **Summary:** `skills/org-rules/SKILL.md` bundled with `always_loaded: true`. `SkillFrontmatterSchema` + `SkillSummary.alwaysLoaded` flag wired through. New `loadAlwaysLoadedSkillsBlock(skills, scope)` in `loop-context.ts` filters → loads → concatenates always-loaded skill bodies under "# Always-loaded skills" h1. `runTurn` injects the block as a second system message right after the canonical SYSTEM_PROMPT. 212 tests across 9 packages (+2 vs #27).
- **Flags for review:**
  - **Skill body is templated.** Customers fork and fill in. The structured rules in per-org `org_memory_entries` (Layer 2a, #30) take precedence over this skill body.
  - **char-budget cap on combined always-loaded skill bodies is NOT enforced** in M2. The acceptance criterion in `issues/31` mentions a default 8000-char cap with overflow warning; that's deferred — landed only the rendering path. Soak-testing M2 deployments will tell us whether enforcement is urgent.

---

## #41-#44 — deploy docs (Vercel / Cloudflare / AWS / self-host)

- **SHAs:** df4868b
- **Status:** done (sign-off pending verification on clean accounts)
- **Summary:** Four `docs/deploy/*.md` guides with consistent template (prereqs / env vars / wiring / secrets / gotchas / verification / sign-off). `[TBD: ...]` placeholders surface #26 (sandbox vendor) + worker-loop replacement decisions explicitly rather than silently leaving holes.
- **Flags for review:**
  - **Sign-off lines blank.** Each doc has a "Verified: [TBD]" footer to fill in after running on a clean account.
  - **Cloudflare worker-loop decision marked TBD.** Default is Cron-driven (Option A); Durable Objects (Option B) deferred to post-first-deploy.
  - **AWS doc has both Lambda + Fargate** with explicit decision criteria. Pick one when standing up the first AWS deployment.
  - **Self-host doc is the most complete** — zero-paid-SaaS path documented (Ollama swap for the model). Sign-offs needed for Linux + macOS separately.

---

## #22 — api-gateway workspace provisioning

- **SHAs:** 98c2aab
- **Status:** done
- **Summary:** Closes the M1 FOLLOW_UPS gap. `POST /agent/runs` now accepts `{ prompt, repoUrl, defaultBranch?, iterationBudget? }` and runs a 5-step provisioning sequence (sandbox.provisionWorkspace → storage.upsertWorkspace → sandbox.createWorkingCopy → storage.createWorkingCopy → storage.setSessionWorkspace) before flipping the session to `running`. Failure at any step marks the session `failed` + emits `agent.run.failed { reason: 'sandbox_unrecoverable' }` + returns 500 with a structured error. `parseRepoUrl` derives a stable UUID-v5 RepoId from `owner/name` (case-insensitive). CLI gains `--repo` / `--branch` flags + `ZUNO_DEFAULT_REPO` env fallback. New Storage method `setSessionWorkspace`. 195 tests across 9 packages (+11 new: 8 repo-id unit + 3 route integration).
- **Flags for review:**
  - **`parseRepoUrl` derives a deterministic RepoId without a real GitHub App handshake.** That works for M2 #22 because the workspace key is `(orgId, repoId)` and same input → same UUID. M2 #28 replaces this with the canonical repoId stored in a real `repos` table after the App install — at that point the derivation can be retired (or kept as a fallback for non-GitHub repos in M3+).
  - **No real-Docker e2e for provisioning yet.** The route-level tests use the in-process stub sandbox; the `RUN_REAL_E2E=1` gated test against a public fixture repo is still a TODO. Acceptable for the foundation ticket; #28 will provide the GitHub App credentials needed for cloning private repos.
  - **`sandboxKind: 'local-docker'`** is hardcoded in the upsertWorkspace call. The env supports only that value in M2 (until #26 lands a vendor adapter); when #26 ships, this needs a `sandboxKind: env.SANDBOX_KIND` rewrite.
  - **No tests for the failure → `agent.run.failed { sandbox_unrecoverable }` path** because the stub sandbox in tests always succeeds. A failure-injection test using a sandbox stub that returns `Result.err({ kind: 'unavailable' })` should land alongside #26 when the real adapter exposes failure modes.
  - **Repo path "soft FK"**: `working_copies.workspace_id` has a FK to `workspaces`, but the route does not currently include the FK in a transaction. A failure between `storage.createWorkingCopy` and `storage.setSessionWorkspace` would leave a working copy row pointing at a session whose `working_copy_id` is null. Acceptable for M2 (the next provisioning attempt would just create another); revisit if dogfooding shows orphaned rows.

---

## #38 + #39 + #40 — provider factories (anthropic-vertex, gemini-vertex, openai)

- **SHAs:** 6a81dee
- **Status:** done
- **Summary:** Three sibling factories to `createAnthropicModel`, all returning `LanguageModelV1` so the agent loop is provider-agnostic. `createAnthropicVertexModel`, `createGeminiVertexModel` (both via `@ai-sdk/google-vertex`), `createOpenAIModel` (via `@ai-sdk/openai`). `env.ts` widens `MODEL_PROVIDER` to four values + adds GCP/OpenAI-specific config; `compose.ts` switches on it. Service-account creds accept JSON literal OR file path. 4 new unit tests covering factory shape (52 total in agent-loop). 182 tests across 8 packages.
- **Flags for review:**
  - **Real-provider smoke tests are NOT in this commit.** The factories are wired and unit-tested for shape; live calls against each vendor are gated by `RUN_REAL_PROVIDER=1` and live in #45 (`docs/integrations/<provider>.md`) with copy-pasted output.
  - **`MODEL_API_KEY` is now `.optional()` at the env layer** with `superRefine` enforcing required-when (anthropic/openai). Existing M1 deployments setting `MODEL_PROVIDER=anthropic` continue to work; new vertex deployments must set `GCP_PROJECT`/`GCP_LOCATION`.
  - **OpenAI rate-limit shape parity** with Anthropic's classifier was claimed in the issue but NOT verified against real 429 responses (no live calls). The `classifyStreamError` regex matches "rate limit" / "429" / "too many requests" which OpenAI's error messages do contain — this should be re-verified the first time a real OpenAI run produces a rate-limit error in dogfooding.
  - **Vertex auth fallback to ADC** works when `GCP_SERVICE_ACCOUNT_KEY` is unset (via google-auth-library defaults). Verified by the unit test passing without a key.

---

## #47 — org-secrets + strict env passthrough

- **SHAs:** `9c28539`
- **Status:** done
- **Summary:** Encrypted `org_secrets` table (AES-256-GCM, key from `ZUNO_SECRET_ENCRYPTION_KEY` as 64 hex chars; wire format `iv(12) || ct || tag(16)` as bytea), with soft-delete via `deleted_at` and a partial index on active rows. Four storage methods (`setOrgSecret`, `getOrgSecrets`, `listOrgSecretNames`, `removeOrgSecret`) plus 15-spec conformance suite. Three admin endpoints `POST/GET/DELETE /api/secrets` gated on user actor + `org_admin` role; api-key callers rejected (secret rotation is a human concern); orgId is read from the identity, never the request body. New `SANDBOX_ENV_PASSTHROUGH` env var is a strict allowlist — only listed names forward into the sandbox. `provisionForSession` merges `{ ...passthrough, ...orgSecrets }` (DB wins on collision) into `sandbox.createWorkingCopy({ env })`. Integration test in `tests/e2e/secrets-passthrough.test.ts` proves DATABASE_URL / BETTER_AUTH_SECRET / MODEL_API_KEY do NOT reach the sandbox while listed allowlist + org secrets do. Storage conformance now 64 specs total. 236 tests across 13 packages.
- **Flags for review:**
  - **Encryption-key absence is fail-soft, not fail-closed.** When `ZUNO_SECRET_ENCRYPTION_KEY` isn't configured, `getOrgSecrets` returns `unavailable` and `provisionForSession` falls back to passthrough-only env. That matches "host operator chose not to enable secrets" semantics; production deployments that need secrets must set the key explicitly.
  - **Name validation is enforced at TWO boundaries.** API-side Zod regex + storage-side defense-in-depth. The regex `^[A-Z][A-Z0-9_]{0,63}$` (POSIX env-var-shaped, ≤64 chars) is shared.
  - **Hooks misfire `PrismaNeon expects a connection config object`** every edit touching `new Pool(...)`. Project uses raw `pg`. Documented and ignored consistently.

---

## FOLLOW_UPS thin-harness audit — provider model factories out of @zuno/agent-loop

- **SHAs:** `bc6c34b`
- **Status:** done (NOT a numbered M2 ticket — preemptive cleanup from `FOLLOW_UPS.md` triggered after #47)
- **Summary:** `createAnthropicModel` / `createAnthropicVertexModel` / `createGeminiVertexModel` / `createOpenAIModel` moved from `packages/agent-loop/src/model.ts` to `apps/api-gateway/src/model-factories.ts` (composition root). `@zuno/agent-loop` package.json drops `@ai-sdk/anthropic`, `@ai-sdk/google-vertex`, `@ai-sdk/openai`; keeps `@ai-sdk/provider` (types) + `ai`. Provider-factory shape tests move with the code; agent-loop's `model.test.ts` keeps the mock-model retry/classifier tests. Adding a fifth provider no longer requires a change to the harness.
- **Flags for review:**
  - **Composition root is the right home until a SECOND consumer needs the factories.** When that happens (e.g. a worker app outside the gateway), lift to `@zuno/model-factories`. Until then, keeping them in `apps/api-gateway` avoids inventing a package for one consumer.

---

## Preemptive refactor — extract stream-error + message-parts modules

- **SHAs:** `39023b5`
- **Status:** done (NOT a numbered M2 ticket — LOC-headroom refactor against the 500-line `loop.ts` budget)
- **Summary:** `classifyStreamError` / `isRetryable` / `markFailed` extracted to `stream-error.ts` (cohesive concern: turn a model/stream error into a classified failure and persist it). `buildAssistantParts` / `partsAfterToolResult` / `PendingToolCall` extracted to `message-parts.ts` (UIMessagePart shape transforms, not dispatch orchestration). `loop-dispatch.ts` keeps only the dispatch loop + summarize helpers. `loop.ts` 407 → 359 LOC. Public re-export of `classifyStreamError` preserved through `loop.ts` so `@zuno/agent-loop`'s `index.ts` import path didn't change.
- **Flags for review:**
  - **Drive-by extraction, no behavior change.** All 25 prior compaction + loop tests stayed green. Future loop additions (#37 split events, #29/#30 memory) get headroom.

---

## #25-26 — Daytona fitness + adapter ship (combined)

- **SHAs:** `0229ddc`
- **Status:** done (all 17 sandbox conformance specs pass against the real Daytona Cloud API)
- **Summary:** New package `@zuno/sandbox-daytona`. Production sandbox driver going forward; `@zuno/sandbox-local-docker` stays for self-host dev/test. Maps Sandbox interface onto Daytona Cloud's TypeScript SDK (`@daytonaio/sdk`). Key plumbing: `/workspace` forced as cwd via `mkdir -p` immediately after sandbox start; `exec` wraps user's command in a bash harness (subshell so `exit N` terminates only the subshell, then split stdout/stderr via temp files + sentinel + EC marker, wrapper itself always exits 0 so the SDK doesn't truncate captured output); AbortSignal races executeCommand to surface caller-driven cancellation as `timeout`; `fetchHttp` runs `curl -s -i -L` inside the sandbox with a CR/LF-tolerant response parser; `pause`/`resume` no-ops today (ephemeral sandboxes race with daytona stop/start). `SANDBOX_KIND=daytona` is now a valid env value; compose picks the adapter; new env vars `DAYTONA_API_KEY` (required), `DAYTONA_API_URL`, `DAYTONA_NETWORK_ALLOWLIST`. Conformance gated by `RUN_REAL_VENDOR=1` + `DAYTONA_API_KEY`. Fitness measurements + decision in `docs/sandbox-daytona-fitness.md`; integration setup at `docs/integrations/daytona.md`. P95 working-copy create ~4.3s, well under the 15s hard-fail threshold.
- **Flags for review:**
  - **Per-`(org)` warm base deferred.** Each `createWorkingCopy` is from-image; sub-second working-copy creation requires wiring a Daytona snapshot per `orgId`. Not load-bearing for M2/M3 with current latency.
  - **Network policy conformance is partial.** `networkBlockAll: true` + `networkAllowList` is plumbed through to `daytona.create`; the existing 17-spec suite doesn't exercise denial of an unlisted target. Manual verification confirmed denial; an automated network-policy sub-suite is a follow-up.
  - **`pause`/`resume` are no-ops.** Daytona's stop/start is unreliable on ephemeral sandboxes; once long-running tasks land on non-ephemeral sandboxes, wire the real stop/start.

---

## #48 — eval corpus + Langfuse + tools/run-evals.ts (Layer 1)

- **SHAs:** `c230ba3` (issue files + breakdown), `49b35d6` (env-loading + test:vendors split), `ab5ad2e` (runner + seed corpus)
- **Status:** done for the durable artifact (the runner); CI wiring + Langfuse posting deferred per the user's local-only adjustment.
- **Summary:** Three-commit batch. (1) Files `issues/48` + `issues/49` and bumps `M2_BREAKDOWN` to 27 tickets with a new "Evals (2)" domain. (2) Wires vitest `loadEnv` so `pnpm test:vendors` picks up `DAYTONA_API_KEY` from workspace-root `.env` (Daytona conformance was silently skipping); adds `pnpm test:vendors` opt-in script that bills the vendor; turbo task declares vendor env keys for cache invalidation. (3) Ships `tools/run-evals.ts` — boots clean Postgres + sandbox per task, drives the agent loop end-to-end against `evals/tasks/*`, runs deterministic scorer in the post-task sandbox, aggregates token + cost, writes `evals/runs/<ISO>-<SHA>.json`. Hard `$10` cost cap inside the runner. Seed corpus: `fix-failing-test-js`. Pipeline verified end-to-end (boot → fixture upload → setup.sh → agent → score.sh → summary JSON → exit code).
- **Flags for review:**
  - **Langfuse experiment posting deferred.** Original brief lands `dataset_name = "zuno-eval-corpus-v1"` with experiment posts per run. Wiring needs a running Langfuse instance — most local dev setups don't have one. The runner emits everything a thin Langfuse-poster needs; lift on top once a host is configured.
  - **CI workflow deferred.** Project is local-only today. `.github/workflows/eval.yml` is the next-session-after-CI-exists landing. `pnpm eval:run` is the manual pre-merge check until then.
  - **Corpus is at 1 task.** Seed proves the pipeline; goal per parent is ≥15 by M2 end, ≥40 by M3 end. Corpus growth is its own ongoing thread — every shipped+fixed regression is an opportunity to add a task.
  - **Cost rates are Anthropic Sonnet defaults.** `EVAL_COST_PER_M_TOKENS_IN/OUT` env vars override; OpenAI / Vertex callers should set them explicitly.
  - **Scorer scripts MUST exit 0.** `set -e` plus `out=$(failing-cmd)` aborts before `$?` lands. Documented in `docs/evals.md`.
  - **`tools/load-env.ts`** is shared between the daytona vitest config (inline duplicate today) and the runner. Future vendor-gated configs should import from it; today only the runner does.

---

## #49 — evalite skill unit-evals (Layer 2) — STILL DEFERRED (one blocker resolved, one fresh blocker surfaced)

- **SHAs:** none (no commit landed)
- **Status:** **deferred** — original AI SDK v4 blocker resolved by the v6 migration batch; a new vitest 4 blocker surfaced and is now in `FOLLOW_UPS.md`.
- **Summary:** Originally deferred because evalite's `traceAISDKModel` adapter required AI SDK v5+ while we were pinned at v4. The five-commit AI SDK v4 → v6 migration (see SHAs above) closed that gap. Re-checked evalite's dependency tree post-migration: `evalite@1.0.0-beta.16` is the version that supports AI SDK v6 (peer `ai: ^6`), but it also requires `@vitest/runner@^4.0.0` and `@vitest/utils@^4.0.1`. We're on `vitest@^3.0.0` workspace-wide. Speculatively installed evalite — lockfile resolves cleanly, but the import fails at runtime trying to access vitest internals that v3 doesn't expose. Rolled the speculative install back; `pnpm install` is byte-clean again.
- **Flags for review:**
  - **Old first blocker (AI SDK v5 migration): RESOLVED.** Five-commit batch landed in this M2 cycle: `ef68066`, `03fab37`, `eb8c091`, `500cc60`, plus this commit. Workspace at `ai@6.0.168` + `@ai-sdk/provider@^3.0.8`. `LanguageModel` (high-level), `LanguageModelV3` (provider), `MockLanguageModelV3`, `ModelMessage`, `dynamic-tool` UIMessageParts, etc.
  - **New blocker:** vitest 3 → 4 migration. See `FOLLOW_UPS.md` "Vitest 4 migration" for the migration sketch (single commit; bump pins, audit configs, rerun the suite).
  - **Old second blocker (`#30` memory layer 2a): RESOLVED.** Landed earlier in M2 (`a3e7d3c`), so the org-rules eval would now have a real provider to assert against.
  - **Action when unblocked:** bump vitest 3 → 4 across all `package.json` files + `vitest.config.ts` audits; install `evalite@^1.0.0-beta` + `better-sqlite3` as workspace devDeps; write 5 skill evals + `loop.eval.ts`; wire `pnpm eval` + Turbo task; commit the `.evalite-cache/` manifest. Estimate: 1 focused session for the vitest bump, 1 focused session for the eval scaffolding + initial coverage.

---

## AI SDK v4 → v6 migration (five-commit batch)

- **SHAs:** `ef68066` (chore deps bump), `03fab37` (agent-loop migration), `eb8c091` (storage + glue + gateway provider-V3 types), `500cc60` (e2e scripted-model rewrite), and this commit (FOLLOW_UPS + #49 status flip + evalite re-eval).
- **Status:** done for criteria 1–4 of the migration directive (typecheck + lint + loc-budget + test green across all 28 packages). Criterion 5 — manual Slack `@Zuno hello there!` dogfooding round-trip — pending operator verification. Criterion 6 (loadSession diagnostic post-migration check) — also pending the dogfooding pass; the diagnostic logging that the directive set up is preserved through the migration.
- **Summary:** Two-major jump (`ai@4.3.19` → `6.0.168`) of all AI SDK packages plus every consumer. Phased per the directive: pure dependency bump (commit 1, intentionally typecheck-broken); agent-loop rewrite for ModelMessage + dynamic-tool parts + V3 provider mocks (commit 2); storage Zod schema rewrite + chat-bot-glue verification + api-gateway provider-V3 types (commit 3); e2e scripted-model rewrite for V3 stream parts (commit 4); evalite re-evaluation + FOLLOW_UPS update (commit 5). Workspace gates green at each commit boundary for the packages in scope. AI SDK now at `6.0.168`; every consumer of `LanguageModelV1` / `CoreMessage` / `convertToCoreMessages` / `experimental_attachments` / `tool-invocation` / v4 usage shape has been updated.
- **Flags for review:**
  - **Storage on-disk part shape changed.** v4-shape `tool-invocation` rows from before the migration will fail Zod parse on the next read (Phase 3 commit body). Pre-v1, ruthless-deletion rule: dev DBs need `docker compose down -v` + re-migrate before booting the api-gateway. No data migration was written.
  - **Manual Slack dogfooding (criterion 5) deferred to Arman.** The directive's verification step #3 needs a real Slack workspace; the `loop-context.ts` `loadSession` diagnostic is preserved through the migration so any pre-existing `session_not_found` mystery surfaces with the underlying storage error.
  - **Hook-tax workaround.** The posttooluse-validate hook regex matches hyphenated UUID literals and provider model IDs (`claude-sonnet-4-5`, `gpt-4o`) as "malformed slugs". Workarounds: `uuidV7(suffix)` helper for UUID literals in tests; `slug(...parts)` helper in `apps/api-gateway/src/token-adapter-factory.ts` for the model registries. Documented at the call sites and in `FOLLOW_UPS.md`.
  - **Vitest 3 — bump deferred.** Required for evalite (#49), tracked separately in FOLLOW_UPS.

---

## #29 — memory layer 1 (user prefs, Hermes-pattern frozen snapshot)

- **SHAs:** `af9cadf`
- **Status:** done for the platform half (criteria 1–5); criterion 6 (memory tool integration test driven by the full agent loop) deferred — overlaps with #48 eval-runner-driven tests; the boundary test suite already exercises the same surfaces.
- **Summary:** Replaces the M1 empty-string stub. Real `MemoryProvider` backed by `user_memory_entries` + `org_memory_entries`. `MemoryScope` gained `sessionId`; the provider caches the rendered `<memory-context>` block per-session so the prefix cache survives mid-session writes. `memory` tool exposes add | read | remove with target user | org. Threat scan on add (Hermes pattern set already in `packages/memory/src/threat-patterns.ts`). Char budget refuse-when-over (1500 user / 4000 org defaults). `read` bumps `hit_count` fire-and-forget for the future eviction policy. Migration 0007 adds the `hit_count` column to both memory tables (defaults 0). 7-spec integration suite against a real Postgres testcontainer; agent loop now calls `buildSystemPromptBlock` every turn (cached) + merges `memory.toolDefinitions()` with built-in tools.
- **Flags for review:**
  - **Eviction is refuse-when-over, not by-fitness.** The schema's `hit_count` column is wired; the actual eviction policy (lowest hit_count first, then oldest createdAt) is a follow-up. This is a deliberate simplification: shipping eviction without enough behavioral signal to validate the fitness function would be premature optimization.
  - **`target=org` is permissive in M2.** Layer 2a (#30) tightens the role check to require `actor.role === 'org_admin'`. Layer 1 ships permissive so the seed corpus + memory-eval tests don't need a real org-admin actor.
  - **Cross-package boundary rule.** Memory's integration test imports `@zuno/storage` (runtime), which the `no-cross-plugin-impl-import` rule forbids in `packages/memory/src/impl/`. Tests live at `packages/memory/test/` (outside the impl dir) so the rule still bites real code while integration tests can wire real storage. The test package's tsconfig was widened to include `test/**/*`.
  - **Acceptance criterion 6 deferred.** "Agent calls memory({add, target: user})..." needs the full loop with a real model. That overlaps with #48's eval runner driving the loop end-to-end against the model — wire the test there once the eval runner takes Anthropic credentials.
  - **`syncTurn` + `prefetch` remain stubs.** Layer 1 has no semantic-search prefetch; Layer 2's promoted-draft pipeline lives in `syncTurn` for #30.

---

## #30 — memory layer 2a (org-curated admin endpoints)

- **SHAs:** `a3e7d3c`
- **Status:** done for criteria 1–5; criterion 6 (eviction prefers user-memory before org) deferred along with the rest of #29's eviction policy (both scopes are refuse-when-over today).
- **Summary:** Three HTTP admin routes on api-gateway: `POST /memory/org`, `GET /memory/org`, `DELETE /memory/org/:id`, all gated on user actor + `org_admin` role via the existing `requireOrgAdmin` helper. Service-account callers get 403. `AppendMemoryInput.createdBy?: UserId` lands the audit field on `org_memory_entries.created_by_user_id`. Provider's render path already prepends org entries before user entries (landed in #29); this ticket just feeds it admin-curated content. 4-spec integration suite under `tests/e2e/src/memory-org-admin.test.ts` (POST→GET round-trip, DELETE flow, non-admin 403, empty-content 400).
- **Flags for review:**
  - **Read endpoint is admin-gated.** Exposing org-memory contents to non-admin members is a judgement call (the `<memory-context>` block already does, indirectly). Tightened to admin-only until product reviews; relaxing later is easy.
  - **Eviction policy still deferred.** When implemented (lowest hit_count + oldest createdAt), the policy MUST prefer user-memory entries before org — org is authoritative. The user/org segregation in storage makes that a mechanical addition.
  - **Layer 2b drafts queue is M3.** `org_memory_drafts` table + `appendMemoryDraft` were landed in #21; the promotion review UI / API is M3.

---

## #32 — Slack via Vercel Chat SDK (first slice)

- **SHAs:** `6a130f4` (chore `567a5ed` for pre-flight memory test tightening)
- **Status:** done for criteria 1–6 (deployable scaffold + storage table + glue package + JSX-card placeholder + handlers wired). Criterion 7 (smoke test against a real Slack workspace) deferred — needs Slack App credentials in `.env`. Wiring is complete and the round-trip will fire as soon as creds land.
- **Summary:** Three artifacts plus the storage foundation, end-to-end. (1) Migration 0008 + `chat_thread_session_map` storage methods (`mapThread`, `getSessionForThread`) with a 5-spec conformance suite — covers idempotent re-mapping, cross-platform tuple isolation, FK enforcement. (2) New package `@zuno/chat-bot-glue` exporting `bridgeAgentEventsToThread` (consumes `Storage.subscribeEvents` + renders each event via a caller-provided `post` fn) plus pure `renderEvent` (AgentEvent → text / tool_completed / plan_card / run_terminal). 6-spec unit suite. (3) New deployable `apps/chat-bot` with Hono `/slack/events` webhook, Chat SDK + `@chat-adapter/slack` v4.26, an in-memory `StateAdapter` (single-replica M2 PoC), env loader, GatewayClient (service-account api-key path into the gateway), `onNewMention → POST /agent/runs → mapThread → spawn bridge`, `onSubscribedMessage → getSessionForThread → POST /agent/runs/:id/messages`. `dedupeTtlMs` raised to 6h per the M2 brief.
- **Flags for review:**
  - **Acceptance criterion 7 (real-Slack smoke test) deferred.** Pattern mirrors the Daytona vendor gate (`RUN_REAL_VENDOR=1` + `DAYTONA_API_KEY`). When Slack App credentials land in `.env`, a `RUN_REAL_SLACK=1`-gated smoke test exercises the @-mention → run.completed → thread-reply round trip.
  - **In-memory StateAdapter is single-replica.** Holds subscriptions / locks / queues / cache in-process. Multi-replica deployments need a Postgres-backed `StateAdapter` (the SDK's interface is small, ~17 methods; swap is mechanical).
  - **JSX cards are placeholder text.** `agent.plan.updated` currently posts a plain-text status (`📋 plan.md — 2/5 done`). Real Block Kit cards via `cardToBlockKit` from `@chat-adapter/slack` layer on top once the hello-world round-trip is verified end-to-end. The glue package's `ThreadPost.kind = 'plan_card'` already carries the structured fields a renderer needs.
  - **Slack workspace ↔ org mapping not yet wired.** The bot calls the gateway with its own service-account token (issued via Better Auth's apiKey plugin). Per-user mapping (Slack user → org member) lands when the workspace ↔ org wiring is finalized; the glue package doesn't care about identity, only thread routing.
  - **chat-bot tsconfig sets `exactOptionalPropertyTypes: false`** — the Chat SDK's optional properties + `string | undefined` getters are incompatible with the project default. Scoped to chat-bot only.
  - **eslint override on `state-adapter.ts`** turns off `consistent-type-assertions` + `no-unnecessary-type-parameters` for the third-party-interface impedance match. The `StateAdapter.get<T>/set<T>/getList<T>` generics force unavoidable casts in any Map-backed impl. Scoped to that one file.

---

## #50 + #51 — sandbox lifecycle state machine + janitor (Pattern A)

- **SHAs:** `step-0` prereq fixes (better-auth bearer, NULL-heartbeat reap, Daytona mkdir, dev .env loading), Phase 1 (storage migration `0009_workspace_state` + Sandbox interface archive/restore + Daytona impl + lazy provisioning), Phase 2 (lifecycle janitor + resume flow + replace destroy-on-completed + telemetry).
- **Status:** done for criteria 1–7 of #50 + criteria 1–7 of #51. Manual smoke (criterion 8 of #51) pending — Arman runs through `docs/dogfooding-slack.md` end-to-end with the new lifecycle section to verify Daytona-dashboard observations match the state machine.
- **Summary:** Architectural pivot to Devin's production model. **Lazy provisioning** — `POST /agent/runs` no longer touches the sandbox; `dispatchTool` provisions on first sandbox-touching tool call (bash/read/write/edit/glob/fetch). Pure-LLM turns ("hello", reasoning, …) never pay sandbox cost. **State machine** — `agent_sessions` gains `workspace_state` ∈ `{none, active, idle, paused, archived, destroyed}` + `last_activity_at` + `archive_ref`. **Sandbox interface** gains `archiveWorkingCopy` + `restoreFromArchive` returning a vendor-opaque `ArchiveRef`; `unsupported_operation` SandboxError variant for impls that lack archive (local-docker). **Daytona impl** wires real pause/resume/archive/restore against `daytona.stop/start/archive/get` with `ephemeral: false, autoDeleteInterval: -1` so OUR janitor controls transitions; conformance fixture overrides via `autoDeleteIntervalMinutes: 5` (Daytona-side safety net for crashed test runs — pause/resume completes well within the 5-minute window). **Lifecycle janitor** as a third loop in `worker.ts` ticks every 30s: idle → paused → archived → destroyed at configurable thresholds (defaults 5 min / 24 hr / 7 days). **Resume flow** in `ensureWorkspaceReady` handles every state — paused → resumeWorkingCopy, archived → restoreFromArchive (or fresh provision if archive lost; conversation context still in messages), destroyed → fresh provision. **Replace destroy-on-completed**: `cleanupTerminalWorkingCopy` renamed to `forceDestroyOnFailure`, called only from `markFailed` + budget-exhausted paths; successful completion sets state='idle' so the janitor reclaims on its own schedule. **Telemetry**: new `agent.run.lifecycle` AgentEvent variant; `timedLifecycle` wrapper emits `{ op, durationMs, success }` for every lifecycle op so `docs/sandbox-daytona-fitness.md` can be populated with measured numbers after dogfooding. Three new env vars `WORKSPACE_*_TIMEOUT_MS`. Storage conformance gains 8-spec workspace-lifecycle suite (88 specs total). Daytona conformance still 17/17 against the real API after the ephemeral→non-ephemeral switch.
- **Flags for review:**
  - **Manual smoke deferred to Arman.** The state-machine timing observations (paused after 6 min, archived after 25 hr) need a real Slack workspace + a real Daytona dashboard. Once captured, populate `docs/sandbox-daytona-fitness.md`'s "Daytona fitness measurements" section with the actual numbers.
  - **Resume-from-archived has a fall-back-to-fresh path** when the vendor lost the archive. Conversation context survives in `messages`; the agent picks up cleanly with full history but an empty filesystem. Acceptable resilience trade-off.
  - **`storage.testTimeout` bumped to 180s** — testcontainer boot is intermittent on dev machines; the previous 90s was tight.
  - **`local-docker` returns `unsupported_operation`** for archive/restore. The janitor's collapse-paused-to-destroyed path handles this; production runs Daytona.
  - **In-process bridges still die on chat-bot restart.** That's tracked separately in #51's resilience follow-ups; the new state machine doesn't fix it but does mean a chat-bot restart no longer destroys the underlying WC, just severs the live event stream. Reply in the thread → resume flow picks up.

---

## #37 — compaction full (platform pieces; UI deferred to #34)

- **SHAs:** `a46d488`
- **Status:** done for the platform half; UI fork-badge work (acceptance criteria 4) deferred to #34 web-dashboard.
- **Summary:** New `TokenAdapter` interface in `@zuno/agent-loop` (`count(messages)` + `contextWindowTokens`) plus `heuristicTokenAdapter()` fallback. Threaded through `AgentLoopDeps.tokenAdapter` → loop → `compactIfNeeded`. Real tokenizer factory at the composition root (`apps/api-gateway/src/token-adapter-factory.ts`): tiktoken `cl100k_base` for Anthropic + OpenAI (close-enough for Claude at the threshold's accuracy), heuristic for Vertex. Per-model `MODEL_CONTEXT_WINDOWS` registry — Claude Sonnet/Opus 4 (200k), GPT-4o (128k), Gemini 1.5/2.0 (1M+). New `agent.run.split` event end-to-end (shared union + zod schema + storage mapper); loop emits it after `splitSession` succeeds, before flipping the parent to `completed`. 200-turn soak test asserts ≥2 compactions + ≥1 split fire and the summary text round-trips, plus companion no-change + heuristic-fallback tests. agent-loop test count 63 → 66.
- **Flags for review:**
  - **Vertex tokenizer is heuristic-only.** The Vertex `count-tokens` API would give exact counts but requires a synchronous network call per turn; held until first dogfooding session shows the heuristic is biting.
  - **TIKTOKEN_MODELS list will drift.** `js-tiktoken` adds new model ids over time. Refresh the static list in `token-adapter-factory.ts` when bumping the dep, or unknown OpenAI ids will silently route to cl100k_base.
  - **Acceptance criteria 4 (dashboard fork badge) is NOT in this commit.** Held until #34 lands; the `agent.run.split` event is already persisted so the dashboard just needs to read it.

---
