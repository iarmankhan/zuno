# Lifecycle resilience conformance suite

**Type:** AFK
**Milestone:** M2 (quality)

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — why this exists

The harness has been hit repeatedly by failures that the existing test suite cannot detect because they only manifest *across process boundaries* or *across worker ticks*:

- The Daytona adapter's in-process `copies` Map evaporated on every `tsx watch` reload, leaving every persisted `working_copy_id` as a zombie reference. Ticket #52 / the durability fix labeled-recovery shipped, but no test covers the failure shape.
- `reapStaleSessions` originally skipped `NULL`-heartbeat sessions, so sessions claimed-before-they-beat never got picked up by any worker. No test exercised the boundary.
- `loadSession` collapsed every storage error to `null` (and therefore "session_not_found"), hiding schema/parse/connection failures. No test caught the silent error-swallow.
- `worker_lost` SessionState rejected `lastHeartbeatAt: null` because the schema didn't allow it; the reaper produced exactly that value. No test covered the round-trip.
- The worker takes ≥30 s to re-claim a session after `outcome=continue` because it relies on heartbeat-staleness; multi-turn sessions stall between turns. No test asserts inter-turn latency.

These bugs share a structural property: **a single in-process unit test never exercises the relevant path because the path is "process A handed off to process B" or "tick N handed off to tick N+1."** The existing storage/sandbox conformance suites cover *correctness within one process*; they don't cover *durability across processes* or *forward progress across ticks*.

This ticket adds a third conformance category — `runLifecycleResilienceConformance` — that every Storage and Sandbox adapter must satisfy. Tests in this suite simulate restarts, mid-turn crashes, orphan cleanup, and inter-turn forward progress.

## What to build

### A. Conformance category

`packages/sandbox/src/conformance/sandbox-resilience.ts` — exports `runSandboxResilienceConformance(factory)`. Plugged into `runSandboxConformance` alongside the existing behavior suite.

Tests (each requires `dropCache` from #durability work; adapters without a cache no-op the hook and pass trivially):

1. **WC durability across cache drop.** Already shipped as test 16 of the behavior suite; move it here so the category is self-contained.
2. **`destroyWorkingCopy` after cache drop actually destroys vendor-side.** Drop cache, call `destroyWorkingCopy(id)`, then attempt `daytona.list({ [WC_ID_LABEL]: id })` (or vendor equivalent) — expect zero hits. Catches the "we orphaned the sandbox because Map miss returned ok-without-action" regression.
3. **Pause + drop cache + resume preserves files.** Currently we test pause+resume in-process. The cross-process variant exercises the full label-recovery + `daytona.start` + `waitUntilStarted` path.
4. **Concurrent recovery is idempotent.** Two `getRecord` calls race after a cache drop; both succeed; only one Map entry results.

`packages/storage/src/conformance/storage-resilience.ts` — exports `runStorageResilienceConformance(factory)`. Plugged into `runStorageConformance`.

Tests:

1. **`reapStaleSessions` claims `NULL`-heartbeat fresh sessions.** Insert a session in `running` state with no heartbeat, call `reapStaleSessions(any)`, expect it claimed.
2. **`reapStaleSessions` produces a parseable `worker_lost` state when heartbeat is `NULL` AND when it's a real timestamp.** Round-trip both shapes through the row-mapper. Catches the `lastHeartbeatAt: null` schema regression.
3. **`getSession` surfaces non-`not_found` errors instead of returning `null`.** Inject a parse failure (e.g. a row with garbage JSONB in `state`); expect a typed error result, not silent collapse.
4. **`updateSessionState` is atomic across concurrent writers.** Two clients try to flip a session from `running` → `completed` and `running` → `failed`; exactly one wins; the loser sees its conflict typed cleanly.

### B. Worker-loop conformance category

`packages/agent-loop/src/conformance/worker-loop-resilience.ts` — new package-level suite, hooked into `tests/e2e` rather than agent-loop's unit tests because it needs a real Storage instance.

Tests (use Postgres + an in-memory or mock sandbox):

1. **Forward progress across `outcome=continue`.** Start a session whose first turn returns `continue`. Assert the worker re-claims and runs the next turn within `pollIntervalMs * 2 + ε` (currently ~2 s). The 30-s wait we have today fails this test.
2. **Worker crash mid-turn → fresh worker resumes.** Force a worker process to crash between `appendMessage` and `setHeartbeat`. A second worker boots, claims via `reapStaleSessions`, finishes the run. Assert the run terminates `completed` not `failed: worker_lost_unrecoverable`.
3. **Janitor self-heals truly-gone WCs.** Mark a session `idle` with a `working_copy_id` that the sandbox does NOT have (deliberate drift). Run `tickLifecycle`. Assert the session ends `workspace_state=destroyed` with `workingCopyId=null` after one tick — never spam-loops.
4. **Lazy provision is idempotent across redundant calls.** Two concurrent first-bash-tool calls trigger two `ensureWorkspace` callbacks. Assert exactly one sandbox is created and both calls converge on the same WC.

### C. Continue-loop fast-path

The existing worker only re-claims via `reapStaleSessions(heartbeatStaleMs)` — sessions in `running` state with a fresh heartbeat sit untouched until the heartbeat goes stale. That's the wrong default after `outcome=continue`. Add a "continue queue" signal:

- `agent-loop`'s `runTurn` returns `outcome=continue`. Worker tick reads outcome; if `continue`, immediately tail-calls `runTurn` again on the same session within the same process loop iteration (subject to the budget guards already in place).
- This makes `pollIntervalMs` only matter for cross-process handoff (worker A crashed mid-session, worker B picks up via stale heartbeat). Same-process continuation is sub-second.

The worker-loop conformance test #1 above is the gate.

### D. CI wiring

These conformance tests run in the existing `pnpm test` path — no new workflow. They use the same Postgres / local-docker fixtures the existing conformance suites use, so cost stays at zero.

The Daytona resilience tests run inside the `vendor-conformance.yml` job from #52 (gated on `RUN_REAL_VENDOR=1`).

## Acceptance criteria

- [ ] `runSandboxResilienceConformance` exists; the four tests run against local-docker (cache-drop tests skip cleanly, destroy/concurrent tests run); they run against Daytona under `RUN_REAL_VENDOR=1`.
- [ ] `runStorageResilienceConformance` exists; the four tests run against Postgres + the in-memory storage impl.
- [ ] `worker-loop-resilience` test suite exists in `tests/e2e`; runs against real Postgres + mock Sandbox; passes.
- [ ] Continue-loop fast-path landed: a session that returns `outcome=continue` runs its next turn within 2 s, not 30 s. Worker-loop test #1 is the gate.
- [ ] A regression PR that re-introduces `loadSession` swallowing storage errors is caught by the storage resilience test.
- [ ] A regression PR that drops the `reapStaleSessions` `NULL`-heartbeat branch is caught by the storage resilience test.
- [ ] A regression PR that re-adds the WC sentinel UUID is caught by the sandbox resilience test (because it would short-circuit lazy provision and the cache-drop test would fail).
- [ ] `docs/conformance.md` (new) explains the three categories — behavior, resilience, and the future "load" / "negative" — and the discipline that any new adapter must pass all categories before being wired into `compose.ts`.

## Out of scope

- Stress / load testing. Resilience here means "correct under failure," not "fast under load."
- Chaos testing (random kills). This ticket adds *deterministic* failure-injection tests, not nondeterministic ones.
- Recovery from a corrupted Postgres row. The fault-domain boundary is "process / worker / vendor restart," not "data corruption."

## Trigger / definition-of-deferred

The continue-loop fast-path (item C) is the single highest-impact piece for daily dogfooding. If the rest of the ticket slips, ship C first as a standalone PR — it's a self-contained worker-loop edit + one test. Per `feedback_no_v15_punts.md`: if anything is deferred from this ticket, it lands in M3, not in a vague "later." No item drops without an issue tagged with the milestone.

## Blocked by

- #52 (vendor-conformance CI) — the Daytona resilience tests are the highest-leverage cases this ticket adds; they only matter if CI actually runs them.

## User stories addressed

- 36 (contributor: CI catches regressions before merge — extends to *cross-process* regressions, not just within-process)
- 26 (operator: agent runs survive worker crashes mid-turn)
- 27 (operator: lifecycle janitor self-heals orphaned workspaces)
