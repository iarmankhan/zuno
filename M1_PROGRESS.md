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

