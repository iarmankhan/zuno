# Sandbox: Daytona fitness + adapter ship

**Type:** AFK (post Daytona credentials)

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Validate Daytona against the existing 17-spec `Sandbox` conformance suite, capture the 5 fitness measurements in [`docs/sandbox-daytona-fitness.md`](../docs/sandbox-daytona-fitness.md), and ship the production adapter `@zuno/sandbox-daytona`.

This supersedes the original split [#25 PoC + #26 impl] tickets. The comparative PoC was dropped — Sprites is gated behind a CC + creating an account isn't justified for an eval. Daytona-only fitness check, ship the adapter, revisit alternatives only if a hard criterion fails.

`createDaytonaSandbox(config)` lives at `packages/sandbox-daytona/`, mirroring the structure of `packages/sandbox-local-docker/`. Implements the full `Sandbox` interface against Daytona's SDK or REST API.

Required behavior beyond the M1 local-docker driver:

- **Per-`(org, repo)` warm base.** `provisionWorkspace` builds the base once, tags it `zuno-base:<orgId>:<repoId>`; subsequent provisions for the same key reuse the warm base.
- **Per-session snapshot.** `Sandbox.snapshot(workspaceId)` returns a snapshot ref usable for `createWorkingCopy({ fromSnapshot })`.
- **Container-level network policy.** Outbound network restricted by allowlist; replaces the host-side `fetchHttp` shortcut M1 took.
- **Resource caps** per working copy: CPU shares + memory limit configurable at provision time.
- **Health/heartbeat** integration with Daytona's status API so `Sandbox.health()` reflects real liveness.

Compose into `apps/api-gateway/src/compose.ts` so `SANDBOX_KIND=daytona` wires the new adapter; `SANDBOX_KIND=local-docker` continues to work for self-hosters.

See TECH_SPEC §3.2 (`Sandbox` interface), §M2 ("Sandbox vendor"), §7.4 (`SANDBOX_KIND` env config), and `docs/sandbox-daytona-fitness.md` for the measurement protocol + hard-fail thresholds.

## Acceptance criteria

- [ ] New package `@zuno/sandbox-daytona` with `createDaytonaSandbox(config)` factory.
- [ ] All 17 specs in `@zuno/sandbox/conformance/sandbox-behavior.ts` pass against real Daytona (gated by `RUN_REAL_VENDOR=1` so CI without vendor creds stays green).
- [ ] Per-`(org, repo)` warm base: provision twice in a row, second provision is <5s P95.
- [ ] Network-isolation test: outbound HTTP without allowlist match is denied; with allowlist match, allowed.
- [ ] `apps/api-gateway/src/env.ts` adds `DAYTONA_API_KEY`, `DAYTONA_BASE_URL`, plus any other vendor-specific config; compose chooses adapter from `SANDBOX_KIND`.
- [ ] All 5 fitness measurements captured in `docs/sandbox-daytona-fitness.md` "Daytona fitness measurements" section with actual numbers + pass/fail.
- [ ] `docs/integrations/daytona.md` exists (per #45's third-party-setup-doc rule).
- [ ] LOC/lint discipline: package follows the same boundary rules as `sandbox-local-docker`.
- [ ] If any hard-fail threshold fires, do NOT ship the adapter — surface in `docs/sandbox-daytona-fitness.md` with the failed metric and escalate to the alternatives appendix.

## Blocked by

None directly — but execution waits on Arman providing Daytona credentials + spend authorization (see `docs/sandbox-daytona-fitness.md` pre-flight checklist).

## User stories addressed

- 4 (hours-long tasks at scale)
- 41 (BAA-covered third parties — deferred until a real healthcare customer asks; documented)
- 42 (deployment choice)
- 45 (real work in sandboxed workspace)
