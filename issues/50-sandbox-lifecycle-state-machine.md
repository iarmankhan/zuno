# Sandbox lifecycle state machine + lazy provisioning

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background

The current architecture is broken in two ways:
1. Every `@-mention` provisions a Daytona sandbox at run-creation time, even for "hello" greetings that never call a tool. Pure waste — sandbox is created, mkdir'd, and destroyed unused.
2. Sessions are destroyed on `completed`, so multi-turn threads break: the second message in a thread tries to use a working copy that's already gone, fails on first tool call.

Architecture chosen (matches Devin's production model):
- **Don't provision until first tool call needs filesystem.** Tool-free turns never touch the sandbox.
- **Sessions stay alive across turns.** The sandbox lives until idle thresholds elapse, NOT until the first turn completes.
- **Three idle thresholds**: `IDLE_TIMEOUT` → pause; `ARCHIVE_TIMEOUT` → archive (cheaper storage); `DESTROY_TIMEOUT` → fully destroy.
- **Vendor-agnostic.** All lifecycle ops go through the `Sandbox` interface; Daytona, E2B, local-docker, etc. each implement with their native primitives.
- **No git assumption.** Persistence is filesystem-state via Daytona's archive primitive — works for coding, research, ops, anything. Commit-per-turn is a separate optional skill, not a harness concern.

## What to build

### A. Schema migration

New migration `0009_workspace_state.sql`:

```sql
ALTER TABLE agent_sessions
  ADD COLUMN workspace_state text NOT NULL DEFAULT 'none'
    CHECK (workspace_state IN ('none','active','idle','paused','archived','destroyed')),
  ADD COLUMN last_activity_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN archive_ref text;  -- vendor-specific archive identifier (Daytona archive id / E2B object key / etc.)

CREATE INDEX idx_agent_sessions_workspace_state_activity
  ON agent_sessions (workspace_state, last_activity_at)
  WHERE workspace_state IN ('idle','paused','archived');
```

`Storage` interface gains:
- `setWorkspaceState(sessionId, state, archiveRef?)`
- `touchActivity(sessionId)` — updates `last_activity_at` to `now()`
- `listSessionsByWorkspaceState(state, olderThan?)` — for the janitor

Conformance specs cover the new methods.

### B. `Sandbox` interface extensions

`packages/sandbox/src/interface/index.ts`:

```typescript
interface Sandbox {
  // existing methods unchanged

  pauseWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;     // already exists
  resumeWorkingCopy(id: WorkingCopyId): Promise<Result<void, SandboxError>>;    // already exists

  // NEW: vendor-agnostic archive primitives
  archiveWorkingCopy(id: WorkingCopyId): Promise<Result<ArchiveRef, SandboxError>>;
  restoreFromArchive(archiveRef: ArchiveRef): Promise<Result<WorkingCopyId, SandboxError>>;
}

export type ArchiveRef = string & { readonly __brand: 'ArchiveRef' };
export const archiveRef = (s: string): ArchiveRef => s as ArchiveRef;
```

Branded `ArchiveRef` is opaque to the agent loop; only the sandbox impl knows what it points at (Daytona archive id, E2B object key, Docker image tag, etc.).

`SandboxError` gains `{ kind: 'unsupported_operation'; reason: string }` for impls that can't archive (local-docker dev sandbox).

### C. Sandbox impls

**`@zuno/sandbox-daytona`** — wire the new primitives:
- `archiveWorkingCopy(id)` → calls Daytona's archive endpoint; returns the Daytona-side archive id as `ArchiveRef`
- `restoreFromArchive(ref)` → calls Daytona's restore endpoint; returns the new WC id

**`@zuno/sandbox-local-docker`** — dev-only adapter:
- `archiveWorkingCopy` returns `Result.err({ kind: 'unsupported_operation', reason: 'local-docker does not support archive; use pause for short idles or destroy for long ones' })`
- `restoreFromArchive` same — returns `unsupported_operation`
- `pauseWorkingCopy` already maps to `docker stop`; `resumeWorkingCopy` to `docker start`. Verify these still work.

The agent loop's janitor (#51) handles `unsupported_operation` by treating it as "skip the archive step, jump straight from paused to destroyed when DESTROY_TIMEOUT fires."

### D. Lazy provisioning in the agent loop

The current flow provisions in the `POST /agent/runs` route. Move this OUT — the route just creates the session row in `workspace_state='none'` with no WC.

Provisioning trigger lives in `dispatchTool` (`packages/agent-loop/src/built-in-tools.ts`):

```typescript
const SANDBOX_TOOLS = new Set(['read','write','edit','bash','fetch','glob']);
// `load_skill` doesn't touch the sandbox.
// `delegate_task` inherits parent's WC.

async function dispatchTool(deps, sessionId, toolName, args, ctx) {
  if (SANDBOX_TOOLS.has(toolName) && session.workspaceState === 'none') {
    // Lazy create on first sandbox-touching tool call
    const created = await provisionWorkspace(deps, session);
    if (!created.isOk()) {
      return err({ kind: 'tool_failed', toolName, reason: 'sandbox provisioning failed: ...', retryable: false });
    }
    // session is now { workspaceState: 'active', workingCopyId: <new-id> }
  }
  // ... existing dispatch
}
```

`provisionWorkspace` is a new helper in `agent-loop`:
1. Fetches org secrets via `Storage.getOrgSecrets`
2. Merges with `SANDBOX_ENV_PASSTHROUGH` allowlist
3. Calls `Sandbox.provisionWorkspace` (returns workspace metadata)
4. Calls `Sandbox.createWorkingCopy({ env: merged })` (the actual VM)
5. Calls `Storage.setWorkspaceState(sessionId, 'active', workingCopyId)` + persists working_copy_id on session

Pure-LLM turns (greetings, "explain this concept", any reasoning that doesn't need files) never trigger provisioning.

### E. Activity tracking

Every turn that runs end-to-end:
- Start of turn: `Storage.touchActivity(sessionId)` (updates `last_activity_at`)
- End of turn: `setWorkspaceState(sessionId, 'idle')` if WC exists and turn produced no error

Every user message appended: `touchActivity(sessionId)`. This is what makes the idle timer reset on follow-ups.

### F. Env config

`apps/api-gateway/src/env.ts`:

```typescript
WORKSPACE_IDLE_TIMEOUT_MS: z.coerce.number().int().positive().default(5 * 60 * 1000),     // 5 min
WORKSPACE_ARCHIVE_TIMEOUT_MS: z.coerce.number().int().positive().default(24 * 60 * 60 * 1000),   // 24 hr
WORKSPACE_DESTROY_TIMEOUT_MS: z.coerce.number().int().positive().default(7 * 24 * 60 * 60 * 1000), // 7 days
```

Document in `docs/dogfooding-slack.md` how to override.

## Acceptance criteria

- [ ] Migration `0009_workspace_state.sql` lands; existing sessions get `workspace_state='destroyed'` with `last_activity_at = now()` (they're already torn down).
- [ ] `Storage.{setWorkspaceState, touchActivity, listSessionsByWorkspaceState}` ship with conformance specs.
- [ ] `Sandbox` interface gains `archiveWorkingCopy`, `restoreFromArchive`. Both Daytona + local-docker impls compile + pass conformance (local-docker returns `unsupported_operation` on archive/restore).
- [ ] `POST /agent/runs` no longer provisions a sandbox; sessions start in `workspace_state='none'`.
- [ ] Lazy provisioning fires correctly: a session that runs a "hello" turn (no tools) ends with `workspace_state='none'` and ZERO Daytona spend; a session whose first turn calls `bash` provisions on that call.
- [ ] `last_activity_at` updates on every user message + every turn boundary.
- [ ] Three new env vars wired with sensible defaults; documented.
- [ ] All existing 17 sandbox conformance specs still pass against both Daytona (with `RUN_REAL_VENDOR=1`) and local-docker.
- [ ] New conformance specs: archive→restore round-trip on Daytona; archive returns `unsupported_operation` on local-docker.
- [ ] Telemetry: `provisionWorkspace`, `archiveWorkingCopy`, `restoreFromArchive` durations logged via observability so we capture real cold-start numbers.

## Blocked by

- `47-org-secrets-and-env-passthrough.md` (lazy provisioning needs the secrets fetch path)
- `21-storage-workspaces-working-copies-memory.md` (storage interface)

## User stories addressed

- 4 (run hours-long task and check on it tomorrow — without paying full sandbox cost overnight)
- 7 (interrupt the agent — sandbox cleanup is automatic)
- 36 (contributor: caps on sandbox spend)
