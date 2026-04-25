# Sandbox conformance suite

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Author the standard conformance battery any `Sandbox` implementation must pass. Lives in `packages/sandbox/src/conformance/index.ts` (already stubbed). Exported as `runSandboxConformance(factory)`. The `local-docker` adapter wires it up in its own test suite and must pass 100% of the battery.

Test categories (TECH_SPEC §3.2): provision-snapshot-restore roundtrip, file-ops correctness (read/write/edit/glob), exec stdout/stderr/exit, signal cancellation, two-children-share-workspace correctness, pause/resume across hibernation.

## Acceptance criteria

- [ ] `runSandboxConformance(() => Promise<Sandbox>)` runs as a Vitest (or chosen test framework) suite when invoked, reporting per-test pass/fail.
- [ ] At least 30 distinct test cases covering the categories above.
- [ ] `local-docker` passes the full suite green in CI.
- [ ] Failure messages cite the conformance test name so an adapter author can map failures to behaviour.
- [ ] README in `packages/sandbox/` documents how a new adapter wires the suite.

## Blocked by

- `02-sandbox-local-docker-provision.md`
- `07-sandbox-exec-fetch-cancel.md`

## User stories addressed

- 36 (swap a plugin without touching the harness)
