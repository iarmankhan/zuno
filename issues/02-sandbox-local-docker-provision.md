# Sandbox: local-docker provision + working copy + file ops

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the `Sandbox` interface methods that cover workspace provisioning and file I/O on a Docker-based local sandbox. `createDockerSandbox(config)` in `packages/sandbox-local-docker/src/index.ts` replaces the current stub.

In-scope methods: `provisionWorkspace`, `snapshot` (via `docker commit`), `createWorkingCopy` (clone branch off base), `destroyWorkingCopy`, `pauseWorkingCopy`, `resumeWorkingCopy`, `readFile`, `writeFile`, `editFile`, `glob`, `health`. Workspaces are containers with the configured base image; working copies are `git worktree`-style clones inside the container.

See TECH_SPEC §3.2 (`Sandbox` interface), §3.2 implementations table.

## Acceptance criteria

- [ ] Provisioning a workspace pulls the base image, clones the configured git remote, runs initial setup, and returns a `SnapshotId`.
- [ ] `createWorkingCopy` clones from `fromSnapshot` (or workspace base) and checks out the requested branch; concurrent working copies on the same workspace don't interfere.
- [ ] `readFile` honours `offset` and `limit`, sets `truncated` correctly, returns `totalLines`.
- [ ] `writeFile` returns the byte count actually written.
- [ ] `editFile` errors if `oldString` doesn't appear exactly once unless `replaceAll: true`; reports `occurrencesReplaced`.
- [ ] `glob` returns paths relative to the working copy root; honours optional `cwd`.
- [ ] `destroyWorkingCopy` is idempotent.
- [ ] All file ops surface failures via `Result.err` with the `SandboxError` discriminated union — never thrown.

## Blocked by

None — can start immediately.

## User stories addressed

- 45 (agent has read/write/edit/glob in a sandboxed workspace)
