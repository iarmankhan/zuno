# Sandbox vendor: ship `@zuno/sandbox-{daytona|sprites}` adapter

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The production sandbox adapter for the vendor chosen in #25. Lives at `packages/sandbox-{daytona|sprites}/` mirroring the structure of `packages/sandbox-local-docker/`. Implements the full `Sandbox` interface against the vendor's SDK or REST API.

Required behavior beyond the M1 local-docker driver:

- **Per-`(org, repo)` warm base.** `provisionWorkspace` builds the base once and tags it `zuno-base:<orgId>:<repoId>`; subsequent provisions for the same key reuse the warm base.
- **Per-session snapshot via `docker commit`-equivalent.** `Sandbox.snapshot(workspaceId)` returns a snapshot ref usable for `createWorkingCopy({ fromSnapshot })`.
- **Container-level network policy.** Outbound network restricted by allowlist passed via constructor; replaces the host-side `fetchHttp` shortcut that M1 took.
- **Resource caps** per working copy: CPU shares + memory limit configurable at provision time.
- **Health/heartbeat** integration with the vendor's status API so `Sandbox.health()` reflects real liveness.

Compose into `apps/api-gateway/src/compose.ts` so deployments with `SANDBOX_KIND=daytona` (or `=sprites`) wire the new adapter; `SANDBOX_KIND=local-docker` continues to work for self-hosters.

See TECH_SPEC §3.2 (Sandbox interface), §M2 (sandbox vendor bullet), §7.4 (`SANDBOX_KIND` env config).

## Acceptance criteria

- [ ] New package `@zuno/sandbox-{daytona|sprites}` with `createSandbox(config)` factory.
- [ ] All 17 specs in `@zuno/sandbox/conformance/sandbox-behavior.ts` pass against the real vendor (gated by `RUN_REAL_VENDOR=1` so CI without vendor creds stays green).
- [ ] Per-`(org, repo)` warm base test: provision twice in a row, second provision is <5s.
- [ ] Network-isolation test: outbound HTTP without allowlist match is denied; with allowlist match, allowed.
- [ ] `apps/api-gateway/src/env.ts` adds vendor-specific env vars (e.g., `DAYTONA_API_KEY`, `DAYTONA_BASE_URL`); compose chooses adapter from `SANDBOX_KIND`.
- [ ] `docs/integrations/{daytona|sprites}.md` exists (covered by #45).
- [ ] LOC/lint discipline: package follows the same boundary rules as `sandbox-local-docker`.

## Blocked by

- `25-sandbox-vendor-poc.md`

## User stories addressed

- 4 (hours-long tasks at scale)
- 41 (BAA-covered third parties)
- 42 (deployment choice)
- 45 (real work in sandboxed workspace)
