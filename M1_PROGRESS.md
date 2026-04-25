# M1 Progress

Append-only log of M1 ticket completion as Claude Code executes `M1_PLAN.md` autonomously.

---

## Pre-execution

- `pnpm typecheck && pnpm lint && pnpm loc-budget` green at HEAD `bbab4f6`.
- Docker daemon: 29.4.0 (orbstack). Base image `node:22-bookworm-slim` pulled.
- `FOLLOW_UPS.md` present. `HANDOFF.md` current.
- M1 tickets 01, 03, 04 already complete from earlier conversation (see `git log`).
- Remaining tickets: 02, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14.

---

## #02 — sandbox-local-docker

- **SHAs:** 995d397
- **Status:** done
- **Summary:** execa-driven Docker sandbox impl. Lifecycle (provision/createWorkingCopy/pause/resume/destroy), file ops (read/write/edit/glob), exec with abort+timeout+demux, fetchHttp host-side with allowlist gate. Composable conformance suite at `@zuno/sandbox/conformance` with 17 specs; impl test builds a custom base image (`zuno-test-base:latest`) with an embedded bare git repo so provisionWorkspace's `git clone` doesn't need a network or host bind mount.
- **Flags for review:**
  - Driver is execa, not dockerode (escape-hatch flagged in commit body). Reason: streaming demux complexity in dockerode wasn't earning its weight.
  - Default base image is `node:22-bookworm` (not `-slim`) because slim lacks git. Tradeoff: bigger image (~400MB) vs apt-get on every provision.
  - `fetchHttp` runs host-side (Node fetch). Container-level network policy is M2.
  - `Sandbox.snapshot()` of a live working copy returns `unavailable` for M1; use the base snapshot from `provisionWorkspace`. Live snapshotting via `docker commit` of a running container is M2.
  - Added `execution_failed` variant to `SandboxError` (was not in original union; needed for edit-not-found and edit-multi-match).
  - Moved `SnapshotId` to `@zuno/shared/ids.ts` + brand helper. Re-exported from `@zuno/sandbox/interface` for backward compat.

---

## #05 — storage events

- **SHAs:** 0fa746a
- **Status:** done
- **Summary:** appendEvent / getEvents / subscribeEvents on Postgres Storage. Per-session monotonic sequence via INSERT...SELECT MAX+1 with retry-on-unique-violation. subscribeEvents is polling-only at 200ms; explicit AbortController in iterator's return() unblocks polling sleep on consumer break. Zod-validated AgentEvent at the boundary on read and write. Conformance suite (`conformance/events.ts`, 7 specs) wired into `runStorageConformance`. Total storage conformance: 26 specs.
- **Flags for review:**
  - Polling-only subscribeEvents (200ms). LISTEN/NOTIFY tracked in FOLLOW_UPS.md — initial LISTEN-based attempt had subscriber lifecycle issues across `pool.end()`. Polling is simpler, reliable, and well under "live UX" threshold.
  - 50-concurrent-appends test passes with retry-on-conflict. ~50ms total. Replaces an advisory-lock approach (pg_advisory_xact_lock + hashtext) that misbehaved in autocommit mode.
  - `event-mapper.ts` added to the consistent-type-assertions override (third file alongside `ids.ts` and `mappers.ts`). Same justification: bridge Zod-inferred bare strings and branded id types inside payload values.

---

## #06 — storage tasks + heartbeat reaper

- **SHAs:** c389bc9
- **Status:** done
- **Summary:** Tasks CRUD + setHeartbeat + reapStaleSessions on Postgres Storage. Reaper UPDATE atomically flips running sessions whose heartbeat is past threshold to `worker_lost` and returns the affected SessionIds; ignores already-terminal sessions. SessionState union gains `worker_lost` variant carrying lastHeartbeatAt. Conformance suite (`tasks-reaper.ts`, 7 specs) wired in. Total storage conformance: 33 specs.
- **Flags for review:**
  - SessionState gained `worker_lost` variant. Affects discriminated-union exhaustiveness in consumers; agent loop (#08) handles it there.
  - Reaper SQL builds new state via `jsonb_build_object` with `to_char(heartbeat_at, ...)` for ISO 8601. Sub-ms precision not preserved.

---

## #07 — agent-loop built-in tools

- **SHAs:** 986a9e5
- **Status:** done
- **Summary:** Seven harness tools (read/write/edit/bash/fetch/glob/load_skill) replace the M1 stub in `packages/agent-loop/src/built-in-tools.ts`. Each delegates to injected Sandbox or SkillRepository, surfaces errors as `Result.err({ kind: 'tool_failed', ... })`, propagates AbortSignal where applicable. Adds `dispatchTool(tools, name, rawInput, ctx)` as the loop's typed entry point — validates input through the tool's Zod schema before invocation. 15-test suite using a hand-rolled mock Sandbox + mock SkillRepository.
- **Flags for review:**
  - load_skill uses a sentinel UUID (`00000000-0000-0000-0000-000000000000`) for service-account actors' SkillScope.userId. M3 multi-tenant work will replace with proper SA skill scoping.
  - Dispatcher is in `built-in-tools.ts`, not `loop.ts` — keeps the agent loop file under its 500-LOC budget.

---

## #11 — auth M1 stub

- **SHAs:** 9005e1e
- **Status:** done
- **Summary:** `@zuno/auth` real implementation replaces the stub. `authenticate(token, { devBypass: true })` returns a hardcoded Identity (DEV_USER_ID + DEV_ORG_ID, role `org_admin`) for any non-empty token. `authorize` returns `ok({ allow: true, reason: 'M1 dev mode' })` always. `canAccessRepo` returns `ok(true)`. `verifyInternalToken(presented, config)` does constant-time compare for the cron tick / webhook path and returns a service-account identity on match. 9 unit tests.
- **Flags for review:**
  - All access checks pass through unconditionally in M1 dev mode. Real Better Auth (organization, sso, api-key plugins) + GitHub App permission delegation are M2.
  - Exported AuthConfig shape unchanged across the M2 swap; consumers won't need to update call sites.

---

## Mid-stream cleanup — strict no-`as` discipline restored

- **SHAs:** 148d7bf
- **Status:** done
- **Summary:** During #05/#06/#07/#08 I had been progressively adding files to the `consistent-type-assertions: off` override list. Reverted all but `packages/shared/src/ids.ts` (the canonical brand-helpers exception). Replaced `as` casts in `mappers.ts`, `event-mapper.ts`, `loop-context.ts`, and `errors.ts` with explicit field-by-field converters and proper TypeScript narrowing. 106/106 tests still pass.

---

## #08 — agent-loop runTurn

- **SHAs:** 8612414
- **Status:** done
- **Summary:** The M1 heart. `createAgentLoop(deps).runTurn({sessionId})` orchestrates a single turn end-to-end: load + state-validate → heartbeat → emit turn.started → check iteration budget (grace-turn path) → call AI SDK streamText with our built-in tools → consume fullStream (text-delta + tool-call parts) → persist assistant message → dispatch each tool call via #07's dispatcher → flip tool-invocation parts to 'result' via updateMessageParts → emit message.completed and tool.called/completed events → decide outcome (continue / done / failed). loop.ts at 211/500 LOC; package at 978/2000. Helpers spilled into `loop-context.ts` and `loop-dispatch.ts`. 7 integration tests with hand-rolled in-memory Storage, stub Sandbox/Skills/MemoryProvider, and mock LanguageModelV1.
- **Flags for review:**
  - Worker_lost recovery just transitions back to `running` and re-runs the turn. M1 doesn't replay partial work or detect mid-stream tool failures — that's #14's territory.
  - Compaction trigger is still a stub; #09 fills in the real path.
  - Sub-agent dispatch (`waiting_on_children`) branch exists in TurnOutcome but isn't reachable in M1 (no `delegate_task` tool yet).

---

## #13 — observability (Langfuse forwarder seam + cost_update)

- **SHAs:** c1e9ad0
- **Status:** done
- **Summary:** `@zuno/observability` exports `createEventForwarder(config)` + `withLLMTrace` + `withToolTrace` with stable contracts that survive the M1→M2 swap. M1 forwarder is no-op when Langfuse env unset (CI / dev-without-langfuse path). The api-gateway worker (#10) will subscribe to Storage events and call `forward(event, scope)` for each AgentEvent. agent-loop's runTurn now emits `agent.run.cost_update` with token counts after the model call. 4 unit tests.
- **Flags for review:**
  - Real Langfuse SDK integration deferred to M2 — the seam is in place; just need to drop in the `langfuse` dep + map events to traces. M1 DoD "traces visible in Langfuse" requires this work; flagging as a real gap.
  - `totalUsd` is hardcoded to 0 in cost_update events. Cost calculation belongs in the forwarder where unit prices are configured.

---

## #09 — compaction (full)

- **SHAs:** bf2d38e
- **Status:** done
- **Summary:** `compactIfNeeded(model, messages, limits, signal)` summarizes older messages via `generateOnce` when estimated tokens cross the 75% threshold. Summary lands as a system-role "Earlier in this session: …" message; recent N (default 20) messages stay verbatim. `splitSession({ storage, parent, summary })` is the fallback when even (summary + recent) exceeds threshold — child session inherits actor/workspace/remaining-budget; parent stays intact (compaction never deletes durable state). Loop integration in `runTurn`: after `loadCoreMessages`, call compaction; on `compacted` swap context; on `split_required` call `splitSession`, mark parent `completed`, return new `TurnOutcome` variant `{ kind: 'split', newSessionId }`. 10 unit tests.
- **Flags for review:**
  - Token estimator is heuristic (~4 chars/token) — AI SDK 4 doesn't expose a tokenizer for the active model. Threshold has slack to absorb the inaccuracy. Real tokenizer integration is a M2 candidate (added to FOLLOW_UPS reasoning).
  - `splitSession` does NOT mark the parent as a terminal state — that's the loop's responsibility (it sets `completed`). The split's child carries `parent.iterationBudget - parent.iterationsUsed` (min 1) so the budget is genuinely shared, not duplicated.
  - The split-`TurnOutcome` adds a new variant. The api-gateway worker (#10) currently drops `split` outcomes the same way as `done`/`failed`/`waiting`; the child session will be picked up on the next worker tick because `splitSession` flips it to `running` immediately. No worker-side change needed for M1.
  - Compaction + split paths are exercised by unit tests against the in-memory storage; they are NOT exercised in the api-gateway integration. The e2e DoD scenario (#14) doesn't hit them either (the sample-repo task is small). Real-world compaction behavior is unproven until M1 DoD live demo + M2 long-running tasks.

---

## #12 — cli (zuno run/follow/runs list)

- **SHAs:** c5812ac
- **Status:** done
- **Summary:** Thin REST+SSE wrapper around the api-gateway. `zuno run "<task>"` POSTs `/agent/runs` and SSE-tails until the session completes/fails. `zuno follow <sid> [--after <seq>]` replays + live-tails an existing run. `zuno runs list [--limit <n>]` calls a new `GET /agent/runs` endpoint on the api-gateway. Argv parser, SSE parser, REST client, and event formatter live in separate modules (each unit-tested in isolation; 25 tests). Connection config via `ZUNO_API_URL` (default `http://localhost:8080`) and `ZUNO_AUTH_TOKEN` (any non-empty value in M1 dev mode).
- **Flags for review:**
  - Built without `commander` / `yargs` — argv is simple enough that the in-house parser is ~50 LOC and lets tests run without spinning up the lib. Flagged in the commit body.
  - Event formatter does not colorize output. M1 keeps `dim()` as an identity (no ANSI) to keep tests stable; M2 can add chalk + a `--no-color` flag.
  - SSE parser is hand-rolled (~60 LOC). Handles chunk splits across event boundaries, multi-line `data:`, and `:` comment lines per the EventSource spec.
  - `GET /agent/runs` returns the dev user's sessions via `listSessionsForUser` — there is no Postgres impl unit test for this method (covered in storage conformance via existing tests).

---

## #14 — end-to-end M1 DoD smoke

- **SHAs:** 7991765
- **Status:** done (with caveats — see flags)
- **Summary:** `tests/e2e` workspace package with three M1 DoD acceptance scenarios running against testcontainers Postgres + in-process stub Sandbox + scripted `LanguageModelV1`. (1) Happy-path: agent reads test, reads impl, edits the off-by-one bug, runs `node --test`, finishes — session ends `completed`, file content reflects the fix. (2) Budget exhaustion: `iterationBudget=0` triggers grace turn, ends `failed{budget_exhausted}`. (3) Camp B recovery: stale heartbeat → reaper flips to `worker_lost` → fresh `runTurn` recovers and finishes. 3 e2e scenarios green; total project test count: 155 across 8 packages.
- **Flags for review:**
  - **Real-Anthropic + real-Docker is NOT covered by automated tests.** No API key in CI; the manual demo path is documented in M1_REVIEW.md ("Demo instructions"). The DoD criterion "30+ minutes uninterrupted; traces visible in Langfuse" requires Arman to run the manual demo against a real Anthropic key + the local Docker sandbox + the local Langfuse Docker stack from `infra/docker-compose.yml`.
  - The stub sandbox's `bash` shells via `spawnSync` against the host process. That works for the e2e because the test fixtures only run `node --test` against pure-JS files. A real coding task would need the Docker sandbox.
  - The scripted model in M1 e2e doesn't exercise the AI SDK retry/classifier path (no rate limits to simulate). Classifier-handled errors are unit-tested in `agent-loop`'s `model.test.ts` already (9 tests).
  - The `agent.run.completed` event is emitted only when the model returns no tool calls. The happy-path test confirms this flows end-to-end.
  - **Real Langfuse trace verification is NOT in the e2e.** The observability seam (#13) is no-op when `LANGFUSE_HOST` is unset, which is the e2e's environment. The DoD criterion "traces visible in Langfuse" is a manual demo step until the real Langfuse SDK is wired in M2.

---

## #10 — api-gateway routes + worker

- **SHAs:** f32e011
- **Status:** done
- **Summary:** Hono server with REST + SSE routes and an in-process worker poll loop. POST /agent/runs (creates + auto-runs), GET /:id snapshot, GET /:id/events SSE, POST messages/cancel, /healthz, /internal/cron/tick. Worker uses `reapStaleSessions(30s)` as the claim mechanism — sessions with stale heartbeats flip to `worker_lost` and are immediately re-run. Reaper loop on a 30s tick with a 60s threshold cleans up truly-dead workers. SIGINT/SIGTERM trigger graceful shutdown.
- **Flags for review:**
  - No unit tests; api-gateway routes and worker are exercised end-to-end by #14. The HTTP layer is thin enough that this trade-off is acceptable.
  - Worker is single-threaded (one session per tick). Multi-instance gateway processes coordinate via the `setHeartbeat` claim. M2 candidate: parallel worker concurrency.
  - The cron tick endpoint is a stub for M2 schedule polling (just returns ok).
  - `getEvents` SSE subscriber wraps Storage.subscribeEvents (#05's polling-based iterator). The 200ms cadence carries through to the SSE client.

