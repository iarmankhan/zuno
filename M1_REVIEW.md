# M1 Review

## Overall status

- **DoD met:** automated criteria — yes; manual demo criteria — pending Arman's verification
  - DoD #1 (`zuno run "fix the failing test"`) — automated against stub sandbox + scripted model in `tests/e2e`. Real-Anthropic + real-Docker is the manual demo path.
  - DoD #2 (agent edits, runs tests, iterates, commits) — automated edit + test path in e2e; commit step exists in CLI/agent flow but is not asserted in e2e (the bash tool can `git commit`, but the scripted model doesn't issue that call).
  - DoD #3 (30+ minutes uninterrupted; traces in Langfuse with token cost) — **manual only**. Langfuse forwarder seam (#13) is in place but the real SDK integration is M2.
  - DoD #4 (worker kill mid-run; reaper picks up; agent resumes) — automated in e2e (`camp B recovery` scenario).
  - DoD #5 (iteration budget exhaustion → grace turn → `agent.run.failed{budget_exhausted}`) — automated in e2e (`budget exhaustion` scenario).
  - DoD #6 (CI green: typecheck, lint, LOC budget, tests) — green at HEAD `06c34d7`. 12 packages typechecked; 0 lint errors; loop.ts 248/500 LOC; agent-loop package 1198/2000 LOC; 155 tests pass across 8 packages.
- **Tickets:** 11 / 11 (#02 #03 #04 #05 #06 #07 #08 #09 #10 #11 #12 #13 #14)
- **Total commits during M1 plan execution:** 36 (from `f8d0aa0 docs: add M1 plan` through `06c34d7 docs: log #14`)
- **Total LOC across `packages/*` and `apps/*` and `tests/*` (excluding test files):** 6,456

## What's working

- **Storage** — Postgres-backed sessions, messages (AI SDK UIMessage shape), events (with monotonic per-session sequence), tasks, heartbeats, schedules, workspaces/working-copies, memory/drafts. Reaper UPDATE atomically flips stale-running sessions to `worker_lost`. 33 conformance specs run against testcontainers Postgres.
- **Sandbox (local-docker)** — execa-driven Docker CLI driver. Lifecycle (provision → snapshot → working copy → pause/resume/destroy), file ops (read/write/edit/glob), exec with abort+timeout+demux, fetchHttp host-side with allowlist gate. 17 conformance specs against a custom test base image with an embedded bare git repo.
- **Skills** — Filesystem-backed repository walking org / user / repo skill roots; `load`, `loadSupporting`, `list`. 23 unit tests.
- **Agent loop** — `runTurn(deps).runTurn({sessionId})` orchestrates load → heartbeat → compaction → budget check → streamText → persist → dispatch tools → emit events → decide outcome (continue / done / failed / waiting / split). Compaction (#09) summarizes older messages when token estimate crosses 75% of context, with session-split fallback when even (summary + recent) exceeds threshold.
- **Built-in tools** — read/write/edit/bash/fetch/glob/load_skill, each delegating to injected Sandbox / SkillRepository. Zod-validated input at the dispatcher boundary; never throw, always Result.
- **Model wrapper** — AI SDK 4 `streamText` for the loop, `generateText` for one-shot compaction. retryWithBackoff classifier-aware (rate_limit, transient_network → retry; auth_revoked, context_overflow → no retry).
- **Auth** — M1 dev-bypass: `authenticate(token, {devBypass: true})` returns hardcoded dev identity for any non-empty token; `verifyInternalToken` constant-time-compares for the cron tick / webhook path.
- **Observability seam** — `createEventForwarder(config)`, `withLLMTrace`, `withToolTrace`. No-op when `LANGFUSE_HOST` unset; stable contracts that survive the M1→M2 swap. `agent.run.cost_update` events flow through the Storage event stream so a future forwarder can pick them up off the bus.
- **api-gateway** — Hono routes (POST /agent/runs, GET /agent/runs, GET /agent/runs/:id, GET /:id/events SSE, POST messages/cancel, /healthz, POST /internal/cron/tick) + in-process worker that uses `reapStaleSessions(30s)` as the claim mechanism. Reaper loop on a 30s tick with a 60s threshold cleans up dead workers. SIGINT/SIGTERM trigger graceful shutdown.
- **CLI** — `zuno run "<task>"`, `zuno follow <sid>`, `zuno runs list`, `zuno help`. Argv parser, SSE parser, REST client, event formatter all unit-tested in isolation.

## Known issues / flags

Pulled from per-ticket `Flags for review` bullets in `M1_PROGRESS.md`, deduplicated:

### Architectural / behavior

- **`fetchHttp` runs host-side** (Node `fetch` from the api-gateway), not from inside the container. Container-level network isolation is M2.
- **`Sandbox.snapshot()` of a running working copy returns `unavailable`** in M1; `provisionWorkspace` returns the base snapshot. Live `docker commit` of a running container is M2.
- **`execa` driver** instead of `dockerode`. dockerode's streaming demux complexity wasn't earning its weight; we shell out to the Docker CLI directly.
- **`worker_lost` recovery just transitions back to `running` and re-runs the turn.** No replay of partial work or detection of mid-stream tool failures — that's a M2 concern. The `agent.tool.completed` event is the contract: if it's missing for a `agent.tool.called`, the turn was interrupted mid-dispatch.
- **Sub-agent dispatch (`waiting_on_children`) branch exists but is unreachable in M1** — there is no `delegate_task` tool. M2.
- **Compaction's token estimator is a heuristic** (~4 chars/token); AI SDK 4 doesn't expose a tokenizer for the active model. Threshold has slack to absorb the inaccuracy. Real tokenizer integration is a M2 candidate.
- **Compacted messages are NOT removed from storage** — they stay durable. Compaction only affects what gets passed to the model on the next turn. Session split inherits remaining iteration budget; parent stays intact.

### Observability gap (real M1 DoD gap)

- **Real Langfuse SDK integration is deferred to M2** — the seam is in place; just need to drop in the `langfuse` dep + map events to traces. M1 DoD "traces visible in Langfuse" requires this work; **flagging as a real gap.**
- **`totalUsd` is hardcoded to 0 in `cost_update` events.** Cost calculation belongs in the forwarder where unit prices are configured (M2).

### Auth gaps (expected)

- **All access checks pass through unconditionally in M1 dev mode.** Real Better Auth (organization, sso, api-key plugins) + GitHub App permission delegation are M2.
- **`load_skill` uses a sentinel UUID** (`00000000-0000-0000-0000-000000000000`) for service-account `SkillScope.userId`. M3 multi-tenant work will replace with proper SA skill scoping.

### Test/CI gaps

- **api-gateway has no unit tests** — routes and worker are exercised end-to-end by #14. The HTTP layer is thin enough that this trade-off is acceptable.
- **Worker is single-threaded** (one session per tick). Multi-instance gateway processes coordinate via the `setHeartbeat` claim. M2 candidate: parallel worker concurrency.
- **`getEvents` SSE subscriber wraps `Storage.subscribeEvents`** (#05's polling-based iterator). The 200ms cadence carries through to the SSE client. LISTEN/NOTIFY tracked in FOLLOW_UPS.md.
- **e2e does NOT cover real-Anthropic + real-Docker.** No API key in CI; the manual demo path is documented below. The DoD criterion "30+ minutes uninterrupted" requires Arman to run the manual demo.

## Open follow-ups added during M1

(See `FOLLOW_UPS.md` for full text.)

- **Threat-patterns dedup to @zuno/shared** — trigger: M2 memory implementation.
- **Per-package Vitest projects + explicit Turbo cache inputs** — trigger: ≥10 packages with test files OR cache misses become noisy in CI.
- **AI SDK v5 migration** — trigger: M1 DoD complete on v4 (now); land as one focused commit before M2.
- **Stream-level retry hardening (callModel mid-stream recovery)** — trigger: dogfooding shows mid-stream errors biting users.
- **HTTP cassette tests for AI SDK calls** — trigger: real provider-side bug surfaces.
- **Decimal precision for cost arithmetic** — trigger: M3 budget enforcement work begins.
- **Hook config misfire on `CoreMessage`** — the posttooluse-validate hook flags `CoreMessage` as v6-deprecated regardless of installed `ai` version; we're on v4 and `CoreMessage` is correct. Workaround: ignore the warning. Trigger: hook config becomes configurable upstream.
- **Real Langfuse SDK integration** — added implicitly by #13's "Real Langfuse SDK integration deferred to M2" flag.
- **Real tokenizer for compaction** — added implicitly by #09's heuristic estimator flag.

## Demo instructions

Step-by-step for Arman to run the M1 DoD scenario locally with the real stack:

1. **Bring up infra:**
   ```sh
   pnpm install
   docker compose -f infra/docker-compose.yml up -d   # Postgres + Langfuse
   ```

2. **Apply migrations:**
   ```sh
   DATABASE_URL=postgres://postgres:postgres@localhost:5432/zuno pnpm --filter @zuno/storage db:migrate
   ```

3. **Boot the api-gateway + in-process worker:**
   ```sh
   export DATABASE_URL=postgres://postgres:postgres@localhost:5432/zuno
   export BETTER_AUTH_SECRET=dev-only-not-secret
   export BETTER_AUTH_URL=http://localhost:8080
   export LANGFUSE_HOST=http://localhost:3001
   export LANGFUSE_PUBLIC_KEY=dev-public
   export LANGFUSE_SECRET_KEY=dev-secret
   export MODEL_ID=claude-sonnet-4-5-20250929
   export MODEL_API_KEY=$ANTHROPIC_API_KEY
   export CRON_INTERNAL_TOKEN=$(openssl rand -hex 32)
   export ZUNO_DEV_AUTH_BYPASS=true
   pnpm --filter @zuno/api-gateway dev
   ```

4. **In a separate shell, point the CLI at it and run:**
   ```sh
   export ZUNO_API_URL=http://localhost:8080
   export ZUNO_AUTH_TOKEN=any-non-empty-string
   pnpm --filter @zuno/cli typecheck   # sanity
   ./apps/cli/src/index.ts run "fix the failing test in foo.test.js"
   ```

5. **Watch the event stream** — token streaming for assistant messages, tool calls in their own line, ending with `[done] session completed` or `[fail] <reason>`.

6. **Langfuse dashboard** at `http://localhost:3001` — once the real SDK lands (M2), traces with token cost will appear here. M1 will show no traces (this is the documented gap).

7. **Worker-restart demo:** while a run is active, `kill <worker-pid>`. The api-gateway must be restarted; the session resumes within 60 s once the reaper flips it to `worker_lost` and the next worker tick picks it up.

## What I want Arman to look at first

Ranked list of the most important review items:

1. **The Langfuse forwarder gap.** #13 ships a stable seam but no real SDK integration. M1 DoD criterion "traces visible in Langfuse" is **not met** in software; only the seam is. This is the only DoD criterion with a known gap. Confirm this is acceptable for M1 declaration or whether to land the SDK now.
2. **The compaction heuristic vs. real tokenizer.** The 4-chars-per-token estimator has slack but will mis-trigger on token-dense content (code blocks, JSON). Confirm whether to ship the heuristic or land a real tokenizer (e.g., `gpt-tokenizer` for Anthropic-compatible bpe approximation) before M2.
3. **The "session split" outcome.** New `TurnOutcome` variant `{ kind: 'split', newSessionId }`. The api-gateway worker drops it the same way as `done`/`failed`/`waiting` — the child session is picked up on the next worker tick because `splitSession` flips it to `running` immediately. Confirm this is the right boundary.
4. **The execa-driver tradeoff in the sandbox.** Larger base image (`node:22-bookworm` not `-slim` because slim lacks git), shell-out instead of dockerode. Confirm before M2 starts adding container-network isolation + Daytona/Sprites adapters.
5. **The e2e's stub-sandbox and scripted model.** They cover wiring but not real-model behavior. Manual demo is the gate for "the agent actually fixes a real failing test." Confirm the manual demo is acceptable as the DoD smoke gate, or whether to wire a guarded e2e variant that runs against Anthropic when an API key is present.
6. **Worker-loss recovery semantics.** A turn interrupted mid-tool-dispatch leaves `agent.tool.called` without a corresponding `agent.tool.completed`. Recovery just re-runs the turn; the model sees the missing tool result and decides what to do. Confirm this is the right contract or whether the loop should detect the orphan event on resume and either re-dispatch or skip.
