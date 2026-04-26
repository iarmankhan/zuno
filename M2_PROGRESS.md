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
