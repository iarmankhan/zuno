# Lifecycle janitor + resume-on-follow-up + replace destroy-on-completed

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background

#50 introduces the workspace state machine + lazy provisioning. This ticket completes the picture:

1. The **janitor** that drives state transitions (active → idle → paused → archived → destroyed) on idle thresholds.
2. The **resume flow** when a follow-up message arrives in a paused/archived/destroyed session.
3. **Replacement of the existing `destroy-on-completed` cleanup** with the new state-machine-driven approach.
4. **Telemetry** so we have real numbers for cold start, pause, resume, archive, restore times.

## What to build

### A. Worker janitor

In `apps/api-gateway/src/worker.ts`, alongside the existing tick + reaper loops, add a third loop running every 30s:

```typescript
async function lifecycleJanitor(): Promise<void> {
  while (running) {
    await tickLifecycle();
    await sleep(30_000);
  }
}

async function tickLifecycle(): Promise<void> {
  const now = new Date();
  const idleThresh = new Date(now.getTime() - env.WORKSPACE_IDLE_TIMEOUT_MS);
  const archiveThresh = new Date(now.getTime() - env.WORKSPACE_ARCHIVE_TIMEOUT_MS);
  const destroyThresh = new Date(now.getTime() - env.WORKSPACE_DESTROY_TIMEOUT_MS);

  // 1. idle → paused
  const idle = await storage.listSessionsByWorkspaceState('idle', idleThresh);
  for (const s of idle.value ?? []) await transitionToPaused(s);

  // 2. paused → archived (or destroyed if archive unsupported)
  const paused = await storage.listSessionsByWorkspaceState('paused', archiveThresh);
  for (const s of paused.value ?? []) await transitionToArchived(s);

  // 3. archived → destroyed
  const archived = await storage.listSessionsByWorkspaceState('archived', destroyThresh);
  for (const s of archived.value ?? []) await transitionToDestroyed(s);
}
```

Each transition function is small, defensive, and idempotent. If a sandbox call fails, log and try again next tick.

`transitionToArchived(s)`:
- Calls `sandbox.archiveWorkingCopy(s.workingCopyId)`
- If returns `Result.ok(archiveRef)` → `setWorkspaceState(s.id, 'archived', archiveRef)`
- If returns `Result.err({kind: 'unsupported_operation'})` → skip archive, jump to `transitionToDestroyed(s)` instead. (Local-docker has no archive; pause stays until destroy.)

`transitionToDestroyed(s)`:
- Calls `sandbox.destroyWorkingCopy(s.workingCopyId)` (or destroys-via-archive-ref for archived sessions if needed)
- `setWorkspaceState(s.id, 'destroyed')`, sets `working_copy_id = NULL`

### B. Resume flow

When a follow-up message arrives in a thread (`onSubscribedMessage` in chat-bot):
- `appendMessage` → `touchActivity` → `updateSessionState({kind: 'running'})` (existing code path)
- The worker tick claims it (existing reaper-claims-NULL-heartbeat fix from earlier)
- `runTurn` starts

The new logic lands in `runTurn` (or rather, in the lazy-provisioning helper from #50). Pre-tool-dispatch, after we've decided we DO need the sandbox:

```typescript
async function ensureWorkspaceReady(deps, session): Promise<Result<WorkingCopyId, SandboxError>> {
  switch (session.workspaceState) {
    case 'none':
      return provisionWorkspace(deps, session); // fresh create

    case 'active':
    case 'idle':
      return ok(session.workingCopyId); // already running, just use it

    case 'paused': {
      const r = await deps.sandbox.resumeWorkingCopy(session.workingCopyId);
      if (!r.isOk()) return err(r.error);
      await deps.storage.setWorkspaceState(session.id, 'active');
      return ok(session.workingCopyId);
    }

    case 'archived': {
      const restored = await deps.sandbox.restoreFromArchive(session.archiveRef);
      if (!restored.isOk()) {
        // Archive corrupted or vendor lost it — fall back to fresh provisioning
        // The agent's conversation context is still intact in messages table
        return provisionWorkspace(deps, session);
      }
      await deps.storage.setWorkspaceState(session.id, 'active', null /* clear archive_ref */, restored.value);
      return ok(restored.value);
    }

    case 'destroyed':
      return provisionWorkspace(deps, session); // fresh create; conversation context intact in messages
  }
}
```

The branch from `'destroyed'` is what ensures threads stay conversational forever — even if the sandbox is gone, the message history is in Postgres, the agent picks up with full context and creates a fresh WC.

### C. Replace destroy-on-completed

In `packages/agent-loop/src/stream-error.ts` and `packages/agent-loop/src/loop.ts`:

The current `cleanupTerminalWorkingCopy` destroys WCs on:
- `markFailed` — failure paths
- budget exhausted
- final completion (no tools)

**Change semantics:**
- `markFailed` (true failure) → still destroy immediately (broken state, not worth keeping)
- budget exhausted → still destroy immediately
- **final completion → DON'T destroy.** Set `workspace_state='idle'` instead. The janitor will pause/archive/destroy it on its own schedule.

```typescript
// Before (current code, in loop.ts after final completion):
await cleanupTerminalWorkingCopy(deps, input.sessionId);

// After:
await deps.storage.setWorkspaceState(input.sessionId, 'idle');
await deps.storage.touchActivity(input.sessionId);
```

`cleanupTerminalWorkingCopy` still exists for the `failed`/`budget_exhausted` paths. Rename it to `forceDestroyOnFailure` to make the intent explicit.

### D. Telemetry

Wrap the lifecycle calls with timing capture:

```typescript
async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const start = Date.now();
  try {
    return await fn();
  } finally {
    const ms = Date.now() - start;
    console.warn(`[zuno/lifecycle] ${label} took ${ms}ms`);
    // Also emit to Storage.appendEvent as a custom event so it shows up in Langfuse traces:
    // event.kind: 'agent.run.lifecycle' { op: label, durationMs: ms }
  }
}

// usage
const r = await timed('createWorkingCopy', () => sandbox.createWorkingCopy(...));
const r2 = await timed('resumeWorkingCopy', () => sandbox.resumeWorkingCopy(...));
const r3 = await timed('archiveWorkingCopy', () => sandbox.archiveWorkingCopy(...));
```

Add a new `AgentEvent` variant: `agent.run.lifecycle` with payload `{ op: string; durationMs: number; success: boolean }`. The chat-bot bridge ignores these (UI noise); they're for observability only.

After the first 5-10 real runs, we'll have actual data to populate `docs/sandbox-daytona-fitness.md` with measured cold-start, pause, resume, archive, restore times.

### E. Test infrastructure

- Existing tests that asserted "completed sessions have working_copy_id = null" need updating: completed sessions now have `workspace_state='idle'` and a still-attached working_copy_id.
- New tests:
  - `dispatchTool` lazy-provisions on first sandbox-touching call when state is 'none'
  - `dispatchTool` skips provisioning when state is 'active'
  - Janitor transitions: idle → paused → archived → destroyed at correct thresholds (use clock injection)
  - Resume from paused: tool dispatch in a paused session calls resumeWorkingCopy first
  - Resume from archived: tool dispatch in an archived session calls restoreFromArchive first
  - Resume from destroyed: tool dispatch in a destroyed session lazy-provisions a fresh WC; agent sees full message history
  - Failure paths still destroy immediately
- Update e2e to cover at least one paused → resumed flow

## Acceptance criteria

- [ ] Lifecycle janitor running as a third loop in api-gateway worker; transitions logged.
- [ ] Resume flow handles all four states (active/paused/archived/destroyed) correctly.
- [ ] `cleanupTerminalWorkingCopy` renamed to `forceDestroyOnFailure`; only called from `markFailed` and budget-exhausted paths.
- [ ] Final-completion path sets state to `'idle'`, does NOT destroy.
- [ ] Lifecycle ops emit `agent.run.lifecycle` events with timing data.
- [ ] All existing tests pass after the semantics shift; new tests added for state machine transitions.
- [ ] `RUN_REAL_VENDOR=1 pnpm test:vendors` still passes — Daytona conformance regression check.
- [ ] e2e test `tests/e2e/m1-dod.test.ts` extended with a paused-then-resumed scenario.
- [ ] `docs/dogfooding-slack.md` updated: explain the new lifecycle, how to override timeouts.
- [ ] After a manual smoke run (Slack `@Zuno hello` then `@Zuno fix the failing test in foo`), verify in Daytona dashboard: only ONE working copy was created (lazy on first tool call), it's still there after the run completes, gets paused after 5 min, archived after 24h.

## Blocked by

- `50-sandbox-lifecycle-state-machine.md`

## User stories addressed

- 4 (hours-long task)
- 36 (contributor: bounded resource usage)
- 39 (contributor: tight feedback on what their PR helped or hurt — measurable lifecycle costs)
