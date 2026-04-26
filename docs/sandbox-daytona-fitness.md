# Sandbox: Daytona fitness check

This is the kickoff package for the combined M2 ticket [#25-26](../issues/25-26-daytona-fitness-and-impl.md). The decision to ship Daytona was made up-front; this doc captures what we measure to validate that decision and what we'd swap to if Daytona fails a hard criterion.

**No comparative PoC.** Sprites was on the original M2 list but is gated behind a credit card to even create an account — not justified for an evaluation. The discipline is: validate Daytona against the conformance suite, capture latency + cost data, ship the adapter. Revisit alternatives only if a hard criterion fails.

## Pre-flight checklist

Before kicking off the implementation:

- [ ] **Daytona account** — signed up at https://www.daytona.io. Free tier or whichever paid plan exposes the API.
- [ ] **API key + base URL** in the local `.env`:
  ```
  DAYTONA_API_KEY=...
  DAYTONA_BASE_URL=...
  ```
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
