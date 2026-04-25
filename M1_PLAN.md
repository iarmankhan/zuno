# Zuno — M1 Execution Plan

**Purpose:** This is the autonomous execution playbook for Milestone 1. Claude Code reads this file, executes each ticket in order without per-ticket approval gates, and produces a single end-of-run review for Arman. The goal is a working v1 he can test against a real coding task.

**North star (M1 DoD, from TECH_SPEC §9):**

1. Engineer runs `zuno run "fix the failing test in foo_test.py"` from CLI against a local Docker sandbox with a real repo.
2. Agent makes a branch, edits code, runs tests, iterates, commits.
3. Run takes 30+ minutes uninterrupted; traces visible in Langfuse with token cost.
4. Worker process killed mid-run; reaper picks up; agent resumes from `session_id`; task completes.
5. Iteration budget exhausted on a deliberate runaway test produces a clean grace-turn summary and `agent.run.failed { reason: 'budget_exhausted' }`.
6. CI green: typecheck, ESLint (incl. boundary lint), LOC budget for agent-loop ≤ 500 / package ≤ 2000, all tests pass.

---

## Universal rules (apply to every ticket)

- **One ticket = one focused commit, or a small focused stack of commits** (e.g., "test infra", "impl + conformance", "doc sync").
- **After each ticket**, run `pnpm typecheck && pnpm lint && pnpm test && pnpm loc-budget`. Do NOT proceed to the next ticket until green. If green can't be reached after best-faith debugging, stop and append the failure to `M1_PROGRESS.md`.
- **After each ticket**, append a short entry to `M1_PROGRESS.md` (create if missing). Format below.
- **Test boundaries, not implementations.** A test should fail when the user-visible contract changes, not when an internal helper is renamed.
- **Conformance suites compose.** `packages/<pkg>/src/conformance/index.ts` calls sub-suites like `runEventsConformance`, `runTasksReaperConformance`, etc. Adding a sub-suite is a one-line change to the index.
- **No `any`, no `as` casts, no `// @ts-ignore` without a justifying comment.** Zod at every boundary (HTTP, DB row → domain, LLM output, webhook payloads).
- **Discriminated unions over strings** for state, policy, event types.
- **`Result<T, E>` for fallible operations.** Throw only for programmer errors.
- **LOC budget:** `packages/agent-loop/src/loop.ts` ≤ 500 LOC, `packages/agent-loop` package ≤ 2000 LOC. CI fails on overshoot. If a ticket would breach, refactor into helper modules within the same package.
- **Auto mode means proceed.** Do not ask Arman per ticket. Use stop conditions below.
- **Reference architectures** (when designing): Claude Code, Devin, Cursor, Hermes, pi-coding-agent. Take the patterns; reject the bloat.

### Stop conditions (pause + write to `M1_PROGRESS.md`, then await Arman)

Stop ONLY when one of these triggers — otherwise keep moving:

1. Spec contradicts itself OR implementation reveals a design hole not anticipated in PRD/TECH_SPEC.
2. A test fails three times after best-faith fix attempts.
3. A library does something unexpected (breaking API change, missing critical feature, unresolvable version conflict).
4. About to make a load-bearing architectural choice not specified in the docs (a new plugin interface, a new persistence shape, a new external dependency at runtime).
5. Auth, security, or compliance call needed that wasn't pre-agreed.

### Escape hatches (proceed but flag in the commit message body)

These don't require pausing:

- Naming choices for internal helpers.
- Choice between two ~equivalent libraries (e.g., `dockerode` vs shelling to `docker` CLI).
- Test infra detail (mock factory shape, fixture format, conformance test naming).
- Polish items that don't change the contract (logging format, error message wording).

### `M1_PROGRESS.md` entry format

```
## #<number> — <name>
- **SHAs:** <list>
- **Status:** done | blocked
- **Summary:** one or two sentences, what shipped.
- **Flags for review:** bullet list, only if there's something Arman should look at later.
- **Stop reason** (if blocked): which stop condition triggered, with detail.
```

---

## Ticket order (dependency order; do not reorder without reason)

```
#02 sandbox-local-docker
#05 storage events
#06 storage tasks + heartbeat reaper
#07 built-in tools
#11 auth M1 stub                   ← can be done anywhere; small
#08 agent-loop turn execution
#13 observability (Langfuse)        ← instrument as we go or retrofit during #08
#09 compaction (full)
#10 api-gateway routes + worker
#12 cli
#14 end-to-end M1 DoD smoke
```

#11 and #13 are small / cross-cutting. Drop them in wherever convenient.

---

## #02 — `@zuno/sandbox-local-docker` impl + conformance suite

**Scope:**

- **Driver:** `dockerode`. Fall back to shelling out via `execa` only if `dockerode`'s streaming demux is unworkable; flag the fallback in the commit message.
- **Base image** built per `(orgId, repoId)` at `provisionWorkspace`. Default base: `node:22-bookworm-slim` + `git curl jq ripgrep`. Repo cloned into `/workspace` at base build. Tag: `zuno-base:<orgId>:<repoId>`.
- **Snapshot** via `docker commit` → returns image ref.
- **Working copy** = `docker run -d --name zuno-wc-<id> -v zuno-vol-<id>:/workspace <snapshotRef>`. Named volume for pause/resume durability. Initial branch: `git checkout -b <branchName>` inside container.
- **File ops via `docker exec`:** read = `cat` with `sed -n` for offset/limit; write = `tee` over stdin; edit = read-mutate-verify-write in process; glob = `cd /workspace && rg --files | rg <pattern>`, fall back to `find`.
- **`exec`:** `docker exec <ctr> sh -c <cmd>`. Stdout/stderr demuxed. `timeoutMs` and `AbortSignal` honored.
- **`fetchHttp`:** validate URL against constructor-injected allowlist BEFORE shelling to in-container `curl`. No allowlist = allow all. Container-level network isolation deferred to M2.
- **Lifecycle:** pause = `docker stop`; resume = `docker start`; destroy = `docker rm -f` + `docker volume rm`; health = `docker info`.

**Conformance specs (in `packages/sandbox/src/conformance/`):**

1. provision → snapshot → createWorkingCopy → readFile of repo file: identical
2. writeFile then readFile roundtrip
3. editFile exact-once: success
4. editFile no match: `Result.err({ kind: 'execution_failed' })`
5. editFile multi-match + `replaceAll=false`: err
6. editFile multi-match + `replaceAll=true`: replaces all, returns count
7. glob returns expected paths
8. exec: stdout/stderr/exitCode for `echo hello && echo bye 1>&2 && exit 7`
9. exec long-running + `AbortSignal.abort()`: cancels, timeout-shaped err
10. exec exceeding `timeoutMs`: timeout err
11. fetchHttp respects allowlist; no allowlist = allow
12. **Two parallel `exec` calls against the same `workingCopyId`** both succeed and see each other's filesystem writes (the sub-agent shared-workspace contract — important to lock)
13. pauseWorkingCopy + resumeWorkingCopy preserves files written before pause
14. destroyWorkingCopy then any op returns `Result.err({ kind: 'not_provisioned' })`
15. `health()` returns ok when daemon reachable

**Test infra:**

- Tests skip with clear message if `docker info` fails. CI must have Docker available.
- One base image built per test file (cache across specs); each test creates own working copy + tears down.
- Verify on at least macOS Docker Desktop + a Linux runner.

**Out of scope:** container-level network restriction (M2), resource caps (M2), Daytona/Sprites adapters (M2 separate tickets).

---

## #05 — Storage `events` table impl + conformance

**Scope:**

- Implement these on `Storage` (already in interface):
  - `appendEvent(input)` — atomic per-session monotonic `sequence` allocation. Use `INSERT ... RETURNING` with a per-session sequence either via row-level lock + `MAX(sequence)+1`, or via a Postgres sequence per session (creating ad-hoc sequences is messy; row-lock approach is fine for M1).
  - `getEvents(sessionId, after?)` — paginated read.
  - `subscribeEvents(sessionId, after?)` — `AsyncIterable<EventRow>`. Use Postgres `LISTEN` + a notification channel keyed by `session_id`. On NOTIFY, query rows with `sequence > lastDelivered`. **Fallback:** if `LISTEN/NOTIFY` is not supported (e.g., some serverless Postgres providers), poll with backoff (1s → 5s).
- Validate event payload via Zod against `AgentEvent` discriminated union (in `@zuno/shared/events.ts`).
- Replay-from-sequence is the same code path as live tail; the SSE endpoint just calls `subscribeEvents(sessionId, after)`.

**Conformance specs (`packages/storage/src/conformance/events.ts`):**

1. `appendEvent` returns row with monotonic `sequence`; subsequent appends increment.
2. `getEvents(sessionId, after)` returns only events after the given sequence.
3. Concurrent `appendEvent` calls for the same session do NOT skip or duplicate sequences (run 50 concurrent appends, assert sequences are exactly 1..50 with no gaps).
4. `subscribeEvents` returns events as they're appended. Open subscription, append 5 events, assert all 5 received in order within timeout.
5. `subscribeEvents` with `after` replays existing events first then live-tails.
6. Cascading delete: deleting a session deletes all its events.
7. Round-trip: every event kind in `AgentEvent` (validate via Zod) persists and reads identically.

**Wire into `runStorageConformance(factory)`** in `conformance/index.ts`.

---

## #06 — Storage `tasks` + heartbeat reaper

**Scope:**

- `Storage.createTask`, `getTask`, `listChildTasks`, `updateTaskStatus` — straightforward CRUD against `tasks` table.
- `Storage.setHeartbeat(sessionId, at)` — UPDATE.
- `Storage.reapStaleSessions(thresholdMs)` — finds sessions where `heartbeat_at < now() - thresholdMs` AND `state.kind = 'running'`. Returns the affected `SessionId[]`. Marks them as `state.kind = 'worker_lost'`. Does NOT re-enqueue (that's the worker's job in #10).

**Conformance specs (`packages/storage/src/conformance/tasks-reaper.ts`):**

1. createTask + getTask + listChildTasks roundtrip
2. updateTaskStatus transitions status correctly
3. setHeartbeat updates `heartbeat_at`; multiple setHeartbeat calls advance the timestamp.
4. reapStaleSessions returns sessions whose heartbeat is older than threshold AND state is `running`; ignores `completed`/`failed` ones.
5. After reapStaleSessions, the session's `state.kind` is `worker_lost`.
6. Cascading delete: deleting a session deletes its tasks.

**Wire into `runStorageConformance(factory)`.**

---

## #07 — `@zuno/agent-loop` built-in tools

**Scope:**

- `packages/agent-loop/src/built-in-tools.ts` already has stubs. Implement all seven, each delegating to the injected `Sandbox`:
  - `read` → `sandbox.readFile`
  - `write` → `sandbox.writeFile`
  - `edit` → `sandbox.editFile`
  - `bash` → `sandbox.exec`
  - `fetch` → `sandbox.fetchHttp`
  - `glob` → `sandbox.glob`
  - `load_skill` → `skillRepository.load` + `skillRepository.loadSupporting` for any frontmatter-declared scripts
- Each tool exports a Zod input schema and a Zod output schema; validation happens at the harness boundary (in the dispatcher).
- Tool errors flow back to the model as `Result.err`; the agent loop wraps the err into a `tool` role message with the error string. Tools never throw.
- All seven honor `AbortSignal` from `ToolContext`.

**Tests (in `packages/agent-loop/src/built-in-tools.test.ts`):**

- For each tool: a happy-path test using a mock `Sandbox` (in-memory implementation that satisfies the `Sandbox` interface).
- Error-path tests: tool input fails Zod → `Result.err`; sandbox returns err → wrapped err returned.
- Cancellation test: long-running `bash` cancelled via `AbortSignal` returns timeout-shaped err.

**Constraint:** the dispatcher (the function that takes a tool name + input and dispatches) lives in `built-in-tools.ts` or a sibling helper, NOT in `loop.ts`. Keeps `loop.ts` ≤ 500 LOC.

---

## #11 — Auth M1 stub (do this any time before #10; small)

**Scope:**

- `@zuno/auth` already exists as a concrete module. Implement an M1 stub: hardcoded single-user identity returned for every request when `ZUNO_DEV_AUTH_BYPASS=true` env var is set.
- Real Better Auth integration deferred to M2.
- Service account API-key check works (validates against an env var-defined fixed key for M1).
- The `authorize(actor, op, resource)` function returns `ok(true)` for any action by the dev user (M1 is trust-the-user mode).
- Repo permissions stub: `canAccessRepo` always returns `ok(true)` for M1; M2 adds GitHub App delegation.

**Tests:** unit tests asserting bypass works only when env is set; otherwise returns `Result.err({ kind: 'invalid_token' })`.

**Out of scope:** SAML, SCIM, organization plugin, real Better Auth wiring, GitHub App.

---

## #08 — Agent loop turn execution

**This is the heart of M1.** Build the actual loop. ≤ 500 LOC for `loop.ts`; spill helpers into sibling files (`loop-context.ts`, `loop-dispatch.ts`, `loop-finish.ts`) all within `packages/agent-loop/`. Total package ≤ 2000 LOC.

**Scope:**

The exposed entry point: `runTurn(deps, sessionId): Promise<Result<TurnOutcome, TurnError>>`.

Inside one turn:

1. **Load** session row + recent messages from `Storage`. Verify session is `state.kind = 'running' | 'waiting_on_children'`. (If `waiting_on_children`, check children — if all terminal, gather results into a `tool`-role message describing each child's `{status, artifact_path, one_line_note}` and proceed; else return early without consuming an iteration.)
2. **Build context:** system prompt (constant for M1) + memory block from `MemoryProvider.buildSystemPromptBlock` (M1 returns empty string) + skills index (names + descriptions from `SkillRepository.list`) + recent messages converted via `convertToCoreMessages`.
3. **Compaction trigger check:** if estimated tokens > 75% of model's context window, call compaction (#09). For M1 ticket #08 ship a stub that always returns "no compact needed" — real implementation lands in #09. Wire the call-site so #09 just fills it in.
4. **Iteration budget check:** if `iterations_used >= iteration_budget`, emit a one-turn grace prompt ("you have one final turn; summarize what's done and bail"). After grace, mark session failed with `reason: 'budget_exhausted'`.
5. **Call model** via `streamText` (AI SDK direct, with the `LanguageModelV1` from `deps.model`). Accumulate the response. Use `onFinish` callback to capture the assistant message.
6. **Persist assistant message** as a UIMessage row in `messages` (`appendMessage` with `role: 'assistant'`, `parts` from the AI SDK response).
7. **Emit events** to the event stream: `agent.turn.started`, `agent.message.token` (during stream), `agent.message.completed`, `agent.tool.called` for each tool call, etc. (Matches the `AgentEvent` taxonomy.)
8. **Dispatch tool calls** if any: for each tool-invocation in the response, run via the dispatcher (#07), capture the result, then `updateMessageParts` to flip that tool-invocation's `state` from `'call'` to `'result'` with the result payload. Emit `agent.tool.completed` event.
9. **Decide next state:**
   - If response had tool calls AND tools succeeded AND budget OK → return `{ kind: 'continue' }` (worker re-enqueues for next turn)
   - If response had no tool calls (model finished) → mark session `completed`, emit `agent.run.completed`, return `{ kind: 'done' }`
   - If a tool dispatched a sub-agent → mark session `waiting_on_children`, emit `agent.run.waiting_on_children`, return `{ kind: 'waiting' }` (NOTE: actual sub-agent dispatch is M2; M1 has no `delegate_task` tool, so this branch is only reachable post-M1)
   - If failed (budget, classifier-unrecoverable error after retries) → mark `failed` with reason, emit `agent.run.failed`, return `{ kind: 'failed', reason }`
10. **Increment iteration counter**, update heartbeat, persist final session state.

**Worker contract:**
- The `apps/api-gateway` worker (#10) calls `runTurn(deps, sessionId)` for each session in a `running` state. If `runTurn` returns `{ kind: 'continue' }`, the worker re-enqueues immediately. If `{ kind: 'done' | 'failed' }`, worker drops it. If `{ kind: 'waiting' }`, worker drops it (re-enqueued when children flip terminal — that's a M2 feature).

**Tests (`packages/agent-loop/src/loop.test.ts` and helpers):**

- Use mock `Storage`, mock `Sandbox`, mock `LanguageModelV1` (the factory from #04), mock `SkillRepository`, stub `MemoryProvider`.
- Happy-path test: model returns "task done" no tools → session marked completed.
- Tool-call path: model returns one tool call → tool result persisted as updated assistant message part → next turn called.
- Budget exhaustion: iteration_used = budget → one grace turn → failed with `budget_exhausted`.
- Classifier-handled error: model returns rate_limit → retry succeeds → continues. Auth error → no retry, fails with `auth_revoked`.
- Crash recovery: persist mid-turn state (session in `running`, messages with last assistant turn, no tool result yet) → re-call `runTurn` → it loads, observes the missing tool result, dispatches the tool, persists. Demonstrates Camp B works.

---

## #13 — Langfuse instrumentation (cross-cutting; do during or right after #08)

**Scope:**

- `@zuno/observability` exposes a small wrapper around the Langfuse client.
- Wire instrumentation into:
  - Every `streamText`/`generateText` call (LLM cost + latency + prompt + completion).
  - Every tool call (name + args summary + duration + status).
  - Session boundary (created → completed/failed) as a Langfuse trace.
- Configure via env: `LANGFUSE_HOST`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`. If unset, instrumentation is no-op (so dev-without-langfuse still works; CI without Langfuse passes).
- M1 DoD requires "traces visible in Langfuse with token cost," so this must work end-to-end against a local Langfuse Docker instance (`infra/docker-compose.yml` already has it).

**Tests:** unit tests verifying wrapper handles enabled/disabled states; smoke test with the local Langfuse asserting at least one trace lands.

---

## #09 — Compaction (full implementation)

**Scope:**

- `packages/agent-loop/src/compaction.ts` already has the trigger (75% threshold). Now implement:
  - **Compaction function:** when triggered, take messages older than the last 20 turns + plan.md preview snippet (M2 feature; for M1, just last-N-turns is fine). Send to a cheap LLM call (model-id configurable; default same as primary) with prompt: "Summarize the following session messages in <500 tokens. Preserve: file paths touched, decisions made, errors encountered." Replace the compacted messages in next-turn context with a single "Earlier in this session..." summary message.
  - **Session split fallback:** if even the recent 20 turns + summary exceed the threshold, create a new session with `parent_session_id = old.id`, system prompt includes the summary, continue execution there. For M1 this can be a basic implementation; deeper testing in M2.
- Compacted messages are NOT removed from storage — they stay durable. Compaction only affects what gets passed to the model on the next turn.

**Tests:**

- Token-count estimator threshold detector unit tests.
- Compaction call: mock LLM returns a summary; assert next-turn context has summary + last 20 messages.
- Session split: when threshold breached even after compaction, new session created with `parent_session_id` set, summary in system prompt.
- Old session preserved (still queryable).

---

## #10 — `apps/api-gateway`: Hono routes + worker poll loop

**Scope:**

The api-gateway is BOTH the HTTP server AND the worker process. Single Node deployable for M1.

**Routes (Hono):**

- `POST /agent/runs` — Zod-validate `CreateRunRequest`, create session via Storage, return `{ sessionId, runUrl, eventsUrl }` immediately.
- `GET /agent/runs/:id` — return snapshot.
- `GET /agent/runs/:id/events?after=<seq>` — SSE stream. Subscribe to `Storage.subscribeEvents`, format as SSE (`id: <seq>\nevent: <kind>\ndata: <json>\n\n`).
- `POST /agent/runs/:id/messages` — append user message to session, mark session as `running` if it was idle.
- `POST /agent/runs/:id/cancel` — set session state to `cancelled`.
- `GET /healthz` — for liveness.

**Auth middleware:** uses `@zuno/auth`. M1 = dev bypass via env var.

**Worker poll loop:**

- A separate async loop running in the same process (M1 simple) that:
  1. Every 1s, query `Storage` for sessions with `state.kind = 'running'` AND `heartbeat_at IS NULL OR heartbeat_at < now() - 30s`.
  2. For each, claim it (atomic UPDATE setting heartbeat to now() with a WHERE that prevents double-claim — `UPDATE ... WHERE heartbeat_at < $threshold RETURNING id`).
  3. Call `runTurn(deps, sessionId)`.
  4. On `{ continue }`: heartbeat continues to advance; loop back next tick.
  5. On `{ done | failed | waiting }`: drop.
  6. Heartbeat is updated WITHIN `runTurn` periodically (e.g., before each LLM call) so long turns don't get reaped.
- Reaper: every 30s, call `Storage.reapStaleSessions(60000)` to mark sessions whose heartbeat is over 60s old as `worker_lost`. Worker poll loop then picks them up on next tick (since `worker_lost` rolls back to claimable per the claim query — adjust state-machine accordingly).

**Tests:**

- Integration test using testcontainers Postgres + a test sandbox stub: POST /agent/runs → poll for events → see `agent.run.completed`.
- Worker crash simulation: kill the worker mid-run; restart; assert session resumes (heartbeat reaper unblocks it).

---

## #12 — `apps/cli`

**Scope:**

A thin CLI wrapping the REST API. Use `commander` or `yargs` (your call; flag in commit).

Commands:

- `zuno run "<task>"` — POST /agent/runs with the task as the first user message. Connect to /events SSE and pretty-print events as they arrive (token streaming for assistant messages, tool calls in their own line). Block until session reaches `done`/`failed`.
- `zuno follow <sessionId>` — connect to /events?after=0 and replay then live-tail.
- `zuno runs list` — GET /agent/runs (M1: just returns recent runs for the dev user).
- Connection config: `ZUNO_API_URL` env var (default `http://localhost:8080`).

**Tests:** unit tests for argv parsing + event-formatter rendering. Smoke against a running api-gateway.

---

## #14 — End-to-end M1 DoD smoke test

**Scope:**

This is the M1 acceptance gate. Add a `tests/e2e/m1-dod.test.ts` (or similar) that does:

1. Starts a local Postgres + Langfuse via `infra/docker-compose.yml`.
2. Boots api-gateway in-process.
3. Provisions a sandbox base from a small public test repo (a fixture committed under `tests/e2e/fixtures/sample-repo` with a deliberately failing test).
4. Calls `POST /agent/runs` with prompt: "Fix the failing test in `sample-repo/foo.test.js`."
5. Waits up to 30 minutes (configurable via env for CI tier; locally lower bound for dev iteration).
6. Asserts: session reaches `completed`; the failing test now passes; a commit exists on the agent's branch.
7. Mid-run worker-kill scenario (separate test): kill the worker process at random within the first 10 turns; restart; assert the run completes successfully via Camp B recovery.
8. Budget-exhaustion scenario (third test): run with `iterationBudget: 3` against a deliberately complex prompt; assert `agent.run.failed { reason: 'budget_exhausted' }` after one grace turn.

This e2e test is the literal expression of M1 DoD #1, #2, #4, #5. CI runs the first scenario on each push (with a generous timeout); the worker-kill and budget-exhaustion scenarios run nightly.

**Out of scope for this ticket:** Slack, web app, sub-agents, multi-tenant, memory layers — those are M2.

---

## End-of-M1 review report

When all 11 tickets are done (or one is blocked beyond stop conditions), write a final report to `M1_REVIEW.md` at the repo root:

```
# M1 Review

## Overall status
- DoD met: [yes / no, which criteria]
- Tickets: <done count> / 11
- Total commits: <count>
- Total LOC across packages/* and apps/*: <count>

## What's working
- [bullet list of demonstrated behaviors]

## Known issues / flags
- [items pulled from per-ticket review-flag bullets, deduplicated]

## Open follow-ups added during M1
- [items added to FOLLOW_UPS.md during this run]

## Demo instructions
- Step-by-step for Arman to run the M1 DoD scenario locally:
  1. `pnpm install`
  2. `pnpm docker:up` (or whatever the compose-up alias is)
  3. `pnpm migrate`
  4. `pnpm dev:gateway` (boots api-gateway + worker)
  5. In another shell: `zuno run "fix the failing test in foo.test.js"` from a checkout of <fixture repo path>
  6. Watch event stream in terminal; final agent commit visible in the repo's working copy
  7. Langfuse dashboard at http://localhost:3001 shows the trace with token cost.
- Worker-restart demo: while a run is active, `kill <worker-pid>`. The api-gateway restarts the worker; the session resumes within 60s.

## What I want Arman to look at first
- [ranked list of the most important review items]
```

---

## Notes on reference architectures (recap)

When designing micro-decisions:

- **Claude Code, Devin, Cursor** — primary references for thin-harness, sub-agent patterns, sandbox lifecycle. Use freely.
- **Hermes Agent (NousResearch)** — pattern reference for session DB, parent_session_id chains, frozen-snapshot memory, threat scanning, error classifier shape, jittered backoff. **CAUTION:** Hermes' implementation is bloated; take the patterns, build the small version.
- **pi-coding-agent** — agentskills.io standard, the previous failure case.
- **Vercel AI SDK** — direct dependency, not a reference. AI SDK 4 is what we're pinned to (FOLLOW_UPS.md notes a pre-M2 evaluation of v5 migration).
- **Better Auth** — adopted in M2; M1 has the auth bypass stub only.

---

## Final pre-execution checklist (before starting #02)

- [ ] `M1_PROGRESS.md` created (or confirmed empty/missing — initialize on first ticket).
- [ ] FOLLOW_UPS.md present (it is).
- [ ] HANDOFF.md current.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm loc-budget` green on the current commit.
- [ ] Docker daemon running locally (for #02).

Once those are confirmed, start with #02. Do not pause for review until either a stop condition triggers or all 11 tickets are done.
