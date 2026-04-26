# Sandbox vendor: 2-day Daytona vs Sprites PoC

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Time-boxed (2 working days) parallel evaluation of Daytona and Sprites as the M2 sandbox vendor. Output is a written recommendation and a recorded decision in `docs/COMPLIANCE.md` — no production code lands in this ticket.

For each vendor, evaluate against the existing `Sandbox` interface (`packages/sandbox/src/interface/index.ts`):

- **Provisioning latency** — cold-start of a workspace from a 100-MB base; warm-start; the conformance `provisionWorkspace → snapshot → createWorkingCopy` happy path against a real instance.
- **Per-`(org, repo)` warm base support** — does the vendor offer a "snapshot a workspace, replay onto a new container in <5s" pattern matching TECH_SPEC §M2 "Per-(org, repo) warm base + per-session snapshot"?
- **Network policy + fetchHttp containment** — can we lock down outbound network at the container level (we deferred this in M1 #02; M2 needs it)?
- **BAA availability** for HIPAA customers — written confirmation from each vendor.
- **Pricing at our projected M2 footprint** (50 concurrent active workspaces, 2 GB each, 8 hours/day average).
- **Self-hosted fallback** — what does the deploy story look like for the open-source self-host customer?

See TECH_SPEC §M2 ("Sandbox vendor"), §3.2 (`Sandbox` interface contract), §"Workspace / sandbox" in PRD.

## Acceptance criteria

- [ ] Two throwaway adapter prototypes (one per vendor) exist on a branch each, NOT merged. Each prototype passes `provisionWorkspace`, `createWorkingCopy`, `readFile`, `writeFile`, `editFile`, `exec`, `destroyWorkingCopy` from the conformance suite — at minimum.
- [ ] Latency measurements (P50, P95) for cold provision + warm working-copy create, captured against a real account on each vendor.
- [ ] Network-isolation test: assert outbound HTTP from inside the container can be denied per-allowlist. Pass/fail per vendor.
- [ ] BAA confirmation email or signed contract draft from each vendor (or a documented "no" with implication).
- [ ] One-page recommendation in `docs/COMPLIANCE.md` (new section "Sandbox vendor decision"): chosen vendor, rationale, the explicit table of measured numbers, reversal cost (what would it take to swap later).
- [ ] Decision committed; the chosen vendor name lands in TECH_SPEC §M2 by editing the existing "Sandbox vendor" line.

## Blocked by

None — can start immediately.

## User stories addressed

- 41 (BAA-covered third parties for healthcare customers)
- 42 (deployment choice — hosted SaaS / dedicated cloud / self-hosted)
- 45 (real work in a sandboxed workspace)
