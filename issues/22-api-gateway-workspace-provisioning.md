# api-gateway: empty-workspace provisioning + credential injection at run creation

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — design walk-back

A previous version of this ticket plumbed `repoUrl` / `defaultBranch` / `gitCloneToken` through the API → sandbox boundary. That design was walked back as a violation of the thin-harness rule: **the harness must not know what git is.** Cloning a repo is a `bash` invocation by the agent, not a platform primitive. The walk-back deletes git/repo concepts from `Sandbox`, `Storage`, the API, and `@zuno/auth`. Credentials needed for clone (or anything else) flow into the sandbox container as opaque env vars, sourced from `org_secrets` (see #47) — the harness never inspects what they're for.

## What to build

`POST /agent/runs` provisions a session-scoped working copy that is **empty** (a container with `/workspace` empty), seeds it with the org's secrets as env vars, and lets the agent + `bash` do everything else.

Route flow:

1. Validate input (zod). New shape: `{ prompt: string; iterationBudget?: number }` — no repo fields.
2. Create the session row.
3. Fetch org credentials: `Storage.getOrgSecrets(orgId)` → `Record<string, string>`. Merge with the gateway's `SANDBOX_ENV_PASSTHROUGH` allowlist (env var listing keys to forward from the gateway's own env — useful in dev / single-user mode).
4. `Sandbox.createWorkingCopy({ branchName, env })` — sandbox container starts with the merged env map injected. No clone phase, no snapshot-from-repo.
5. `Storage.setSessionWorkspace(sessionId, workingCopyId)`.
6. Append the user's prompt as the first message; flip session to `running`.
7. On any provisioning error, mark `agent.run.failed { reason: 'sandbox_unrecoverable' }` and 500 with the structured error.

Sandbox interface change (#22 owns the diff):

- `ProvisionWorkspaceInput` deletes `orgId`, `repoId`, `gitRemote`, `defaultBranch`, `gitCloneToken`. The method becomes argument-light — possibly empty input with just an optional base-image override.
- `CreateWorkingCopyInput` gains `env?: Record<string, string>` — opaque env passthrough into the container at start time.
- `@zuno/sandbox-local-docker` updated: drop the `git clone` step from `provisionWorkspace`; the committed snapshot is just the base image with required tooling preinstalled (git, curl, jq, ripgrep). `createWorkingCopy` does `docker run -e KEY=VAL ...` for each env entry.

Storage:

- `Storage.upsertWorkspace`: drop the repo concept. Workspaces become per-org sandbox-vendor records (or the table goes away entirely; see #47 / #21 follow-up). Decide during implementation; if dropping, write a migration that simplifies `working_copies` to point only at sessions.
- `Storage.setSessionWorkspace(sessionId, workingCopyId)`: unchanged.

CLI:

- `zuno run "<prompt>"` drops `--repo` and `--branch` flags. The prompt is where repo intent lives ("Clone https://github.com/foo/bar and..."). Document this convention in `apps/cli/README.md`.

The agent loop is unchanged — it already operates against `ctx.workingCopyId`, which is now real but empty. The agent's first `bash` call is whatever it judges appropriate for the prompt (typically `git clone`).

See TECH_SPEC §5.2 (REST endpoints), §3.2 (Sandbox interface — revised by this ticket), `issues/47-org-secrets-and-env-passthrough.md` (credentials), `FOLLOW_UPS.md` "POST /agent/runs workspace provisioning gap" (the original misframing this ticket replaces).

## Acceptance criteria

- [ ] `POST /agent/runs` accepts `{ prompt, iterationBudget? }`. No `repoUrl` field. Bodies that include unexpected fields fail closed (zod `.strict()`).
- [ ] Successful POST persists a session + working copy. The session's `working_copy_id` is non-null and points at a live container.
- [ ] Org secrets fetched via `Storage.getOrgSecrets` AND `SANDBOX_ENV_PASSTHROUGH` allowlist forward into the container. Both verified with an integration test that asserts a `bash echo $TEST_KEY` returns the expected value.
- [ ] `Sandbox.ProvisionWorkspaceInput` no longer mentions `gitRemote`, `defaultBranch`, `gitCloneToken`, `orgId`, `repoId`. Type-check enforced.
- [ ] `@zuno/sandbox-local-docker.provisionWorkspace` no longer runs `git clone`. The base snapshot is just the base image + tooling.
- [ ] `@zuno/auth` no longer exports `canAccessRepo`. The function and its consumers are deleted.
- [ ] CLI `zuno run` no longer accepts `--repo` / `--branch`. Existing callers using those flags get a clear deprecation message that points them to using a prompt that includes the repo URL.
- [ ] Provisioning failure (image pull error, env injection error, sandbox unhealthy) emits `agent.run.failed { reason: 'sandbox_unrecoverable' }` and returns 500 with the structured error shape.
- [ ] All existing tests pass after the deletions. Tests exercising the old repo-aware route are removed or rewritten.
- [ ] `tests/e2e/m1-dod.test.ts` updated: stub sandbox no longer pre-seeds `foo.js`/`foo.test.js`; the scripted model gains a `bash` call that creates the files inline (writing the same fixture content) before reading them — proving the empty-workspace flow end-to-end.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md` (already done — but the `repos` reference here is now optional)
- `47-org-secrets-and-env-passthrough.md` (the credentials mechanism this depends on)

## User stories addressed

- 1 (talk to agent, fix failing test)
- 11 (access the same private repos I have) — via env-injected credentials, not platform integration
- 45 (real work — read/write/edit/bash/glob in sandboxed workspace)
