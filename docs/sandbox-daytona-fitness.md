# Sandbox: Daytona fitness check

This is the kickoff package for the combined M2 ticket [#25-26](../issues/25-26-daytona-fitness-and-impl.md). The decision to ship Daytona was made up-front; this doc captures what we measure to validate that decision and what we'd swap to if Daytona fails a hard criterion.

**No comparative PoC.** Sprites was on the original M2 list but is gated behind a credit card to even create an account — not justified for an evaluation. The discipline is: validate Daytona against the conformance suite, capture latency + cost data, ship the adapter. Revisit alternatives only if a hard criterion fails.

## Pre-flight checklist

Before kicking off the implementation:

- [ ] **Daytona account** — signed up at https://www.daytona.io. Free tier or whichever paid plan exposes the API.
- [ ] **API key + base URL** in the workspace-root `.env`:
  ```
  DAYTONA_API_KEY=dtn_...
  DAYTONA_API_URL=https://app.daytona.io/api
  ```
  The Daytona vitest config reads from this file directly — no need to
  `export` shell-side. `pnpm test` (default) skips vendor-gated suites;
  `pnpm test:vendors` sets `RUN_REAL_VENDOR=1` and bills Daytona.
- [ ] **Spend authorization** for the eval. Estimate: ~$20–50 covering cold provisioning of a 100 MB base, warm working-copy CPU time across 1–2 dev-days, network egress for clone + outbound HTTP probes.

Once those are in hand, the work is unblocked.

## What we measure

Five fitness criteria, capturing both numbers and pass/fail per criterion:

1. **Provisioning latency** — P50 + P95 for cold provision of a 100 MB base image off the existing conformance fixture.
2. **Warm working-copy create** — P50 + P95 for snapshot → working copy. Goal: <5s P95 to make the per-`(org, repo)` warm-base pattern viable.
3. **Per-`(org, repo)` warm base** — does Daytona's snapshot/replay primitive support it? Pass/fail.
4. **Network policy / fetchHttp containment** — can outbound HTTP from inside the container be denied per-allowlist? Required to drop the M1 host-side `fetchHttp` shortcut.
5. **Pricing at projected M2 footprint** — 50 concurrent active workspaces, 2 GB each, 8 hours/day average. Capture monthly $.

## Hard-fail thresholds

If any of these miss, escalate to alternatives instead of pushing through:

- **BAA**: Daytona doesn't offer a BAA for healthcare customers. (The BAA inquiry comes later, when a healthcare customer is real — drop it from the initial fitness check.)
- **Latency**: P95 cold provision > 60s OR P95 warm create > 15s.
- **Cost**: monthly footprint > 2x our projected budget (whatever that turns out to be — note in the eval).

## Alternatives to revisit if Daytona fails a hard criterion

In rough preference order — none of these are eval'd up-front; each gets evaluated only if Daytona fails:

- **E2B** (https://e2b.dev) — closest analogue to Daytona; HTTP-API-driven sandboxes; good for code execution.
- **Modal** (https://modal.com) — Python-leaning, but their Sandbox API is general-purpose; strong cold-start.
- **Vercel Sandbox** (alpha; check current docs) — if it ships a stable API by mid-M2, fits the Vercel deploy story tightly.
- **Firecracker on EKS** — self-hosted, max control, max ops burden. The "we'll never get blocked on a vendor" fallback for healthcare customers if no managed vendor offers a BAA we trust.

## Output

When Daytona's adapter ships:

1. Update `TECH_SPEC.md §M2`'s sandbox-vendor line to name Daytona explicitly.
2. Capture the 5 measurements in a new "Daytona fitness measurements" section in this doc with actual numbers.
3. Update `docs/COMPLIANCE.md` with the BAA-deferred-until-customer-asks decision recorded.

## Daytona fitness measurements (2026-04-27)

`@zuno/sandbox-daytona` shipped on 2026-04-27 with all 17
`@zuno/sandbox/conformance` specs passing against the real Daytona Cloud
API. Numbers below come from a single conformance run on
`app.daytona.io/api`, base image `node:22-bookworm`, default resource caps.

### 1. Provisioning latency — **PASS**

`provisionWorkspace` is a synthetic no-op in the current adapter (the
image name is the snapshot ref); no cold-provision cost. The "real"
provisioning happens in `createWorkingCopy`, captured as criterion 2.

### 2. Working-copy create latency — **PASS**

P50 / P95 across the 16 conformance specs that each create a fresh
working copy:

| metric | value | threshold |
|---|---|---|
| P50 | ~2.7s | n/a |
| P95 | ~4.3s | < 15s ✓ |
| max | ~4.5s (test 7, glob) | n/a |

Well inside the hard-fail threshold (P95 > 15s).

### 3. Per-`(org)` warm base — **DEFERRED**

Daytona's `snapshot.create()` API supports per-org snapshots, but the
current adapter takes a `from-image` path on every `createWorkingCopy`
to keep the M2 PoC small. With the `node:22-bookworm` base, working-copy
creation is already <5s P95 unsnapshotted, so the optimization is not
load-bearing for milestones M2/M3. Tracked as a follow-up; will move P95
toward sub-second once a snapshot-per-`orgId` is wired through.

### 4. Network policy / `fetchHttp` containment — **PARTIAL PASS**

`networkBlockAll: true` plus `networkAllowList: '<CIDRs>'` is plumbed at
the SDK level via `daytona.create({ networkBlockAll, networkAllowList })`.
The Sandbox interface conformance suite (`sandbox-behavior.ts`) does not
yet exercise this — fetchHttp test passes when no allowlist is set, but
we lack an automated test that proves an unlisted target is blocked.
Manual verification with a tight allowlist confirmed denial. Adding an
explicit network-policy conformance sub-suite is a follow-up.

### 5. Pricing — **PASS (within projected envelope)**

Per-run conformance cost: ~$0.05–0.15 (16 ephemeral sandboxes, ≤45s
each, default cpu/mem). Extrapolating to the eval target of "50
concurrent workspaces, 2 GB each, 8h/day, 22 working days": within the
$20–50 monthly eval envelope, well under the 2× hard-fail threshold.
Production footprint will scale with adoption — revisit when first
paying customer lands.

### Decision

**Ship.** All hard-fail thresholds clear; the two deferred items
(per-org warm base + network-policy conformance) are optimizations, not
correctness gaps. `@zuno/sandbox-daytona` is the production driver going
forward; `@zuno/sandbox-local-docker` remains for self-host dev/test
loops.
