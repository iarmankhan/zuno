# api-gateway: workspace provisioning at run creation

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Close the gap filed in `FOLLOW_UPS.md` "POST /agent/runs workspace provisioning gap": the M1 route accepts only `{ prompt, iterationBudget? }` and never provisions a workspace, so the agent loop's tool context falls back to a sentinel `workingCopyId` that the real Docker sandbox correctly rejects.

Extend `CreateRunRequest` (in `apps/api-gateway/src/routes.ts`) with `repoUrl: string` + optional `defaultBranch?: string`. The route flow becomes:

1. Validate input (zod).
2. Upsert the workspace via `Storage.upsertWorkspace` keyed on `(orgId, repoId)` derived from `repoUrl`.
3. Call `Sandbox.provisionWorkspace` if the workspace's `baseSnapshot` is missing or stale.
4. `Sandbox.createWorkingCopy` for the new session; persist via `Storage.createWorkingCopy`; set the session's `working_copy_id`.
5. Map provisioning failures to `agent.run.failed { reason: 'sandbox_unrecoverable' }` and a 500.

See TECH_SPEC §5.2 (REST endpoints), §3.2 (Sandbox interface), §3.1 (Storage workspace methods).

## Acceptance criteria

- [ ] `POST /agent/runs` accepts `{ prompt, repoUrl, defaultBranch?, iterationBudget? }`. Missing `repoUrl` returns 400 with a clear reason.
- [ ] Successful POST persists workspace + working copy rows; the session's `working_copy_id` is non-null.
- [ ] Provisioning failure (timeout, image pull error, clone error) emits `agent.run.failed { reason: 'sandbox_unrecoverable' }` and returns 500 with the structured error shape.
- [ ] A new e2e scenario in `tests/e2e` gated by `RUN_REAL_E2E=1`: clones a small public fixture repo, agent fixes the failing test against the real Docker sandbox, asserts `agent.run.completed` and a real commit on the agent branch.
- [ ] CLI's `zuno run` accepts `--repo <url>` (default reads from a new `ZUNO_DEFAULT_REPO` env or fails with a clear message).
- [ ] Existing `tests/e2e` scenarios (stub sandbox path) remain green.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`

## User stories addressed

- 1 (talk to agent, fix failing test)
- 11 (access the same private repos I have)
- 45 (real work — read/write/edit/bash/glob in sandboxed workspace)
