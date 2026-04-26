# Sandbox Vendor PoC — Daytona vs Sprites

This doc is the kickoff package for M2 issue [#25](../issues/25-sandbox-vendor-poc.md). It lists exactly what Arman (or whoever drives procurement) needs to do BEFORE the 2-day eval can run, plus the BAA-inquiry templates to send each vendor.

## Pre-eval checklist

Before kicking off the PoC, the following must be in place:

- [ ] **Daytona account** — signed up at https://www.daytona.io. Confirm whether the free tier exposes the API or a paid plan is required (the eval will need API access).
- [ ] **Sprites account** — signed up at the vendor's site. **NOTE:** verify the vendor name; "Sprites" may be the working name from internal discussion. If it's actually a different vendor (e.g., E2B, Modal, Daytona's competitor), substitute the real name throughout this doc and the related issues.
- [ ] **API keys + base URLs** for both vendors, written into the local `.env`:
  ```
  DAYTONA_API_KEY=...
  DAYTONA_BASE_URL=...
  SPRITES_API_KEY=...
  SPRITES_BASE_URL=...
  ```
- [ ] **Spend authorization** for the eval. Estimate: ~$20–50 each, covering:
  - Cold provisioning of a 100 MB base image (3-5 reps)
  - 8 hours of warm working-copy CPU time per vendor over 2 dev-days
  - Network egress for git clone + outbound HTTP probes
- [ ] **BAA inquiries sent** (templates below). Both responses need to come back BEFORE we make a recommendation in `docs/COMPLIANCE.md`.

Once those are in hand, the PoC is unblocked and can run per the protocol in [`issues/25-sandbox-vendor-poc.md`](../issues/25-sandbox-vendor-poc.md).

---

## What the eval measures

For each vendor the eval captures these data points (see `issues/25` for the full criteria):

1. **Provisioning latency** — P50 + P95 for cold provision of a 100 MB base image.
2. **Warm working-copy create** — P50 + P95 for snapshot → working copy.
3. **Per-`(org, repo)` warm base** — does the vendor offer a "snapshot a workspace, replay onto a new container in <5s" pattern?
4. **Network policy** — can outbound HTTP from inside the container be denied per allowlist?
5. **Pricing at projected M2 footprint** — 50 concurrent workspaces, 2 GB each, 8h/day average.
6. **Self-host fallback** — what does the deploy story look like for the open-source self-host customer?
7. **BAA availability** — written confirmation (or documented "no").

Each vendor gets a throwaway adapter prototype on its own branch that passes the conformance specs in `packages/sandbox/src/conformance/sandbox-behavior.ts` for read/write/edit/exec/destroy at minimum.

---

## BAA inquiry email templates

### Template A — Daytona

> Subject: BAA availability for healthcare-customer use of Daytona
>
> Hi Daytona team,
>
> We're evaluating Daytona as the sandbox provider for Zuno (an open-source coding-agent platform). One of our pilot customers requires HIPAA-aligned infrastructure across the entire request path, including the sandbox layer.
>
> Could you confirm:
>
> 1. Is a Business Associate Agreement (BAA) available for Daytona, and at what plan tier?
> 2. Which Daytona regions / data residency options carry the BAA?
> 3. What's the typical timeline from contract request to signed BAA?
> 4. Are any features excluded under your standard BAA (e.g., specific APIs, integrations, debugging surfaces)?
>
> If Daytona doesn't offer a BAA, please let us know — we'll document that in our compliance posture and route healthcare workloads to a different sandbox.
>
> Thanks,
> [Arman / Somethings]

### Template B — Sprites (or whichever vendor)

> Subject: BAA availability for healthcare-customer use of [Vendor]
>
> Hi [Vendor] team,
>
> We're evaluating [Vendor] as the sandbox provider for Zuno (an open-source coding-agent platform). One of our pilot customers requires HIPAA-aligned infrastructure across the entire request path, including the sandbox layer.
>
> Could you confirm:
>
> 1. Is a Business Associate Agreement (BAA) available for [Vendor], and at what plan tier?
> 2. Which regions / data residency options carry the BAA?
> 3. What's the typical timeline from contract request to signed BAA?
> 4. Are any features excluded under your standard BAA?
>
> If [Vendor] doesn't offer a BAA, please let us know — we'll document that in our compliance posture and route healthcare workloads elsewhere.
>
> Thanks,
> [Arman / Somethings]

---

## After the PoC

Output of the PoC lands in two places:

1. **Decision recorded in `docs/COMPLIANCE.md`** — new section "Sandbox vendor decision" with the chosen vendor, the measured numbers, and the reversal cost (what it would take to swap later).
2. **TECH_SPEC.md §M2 line** — the existing "Sandbox vendor" line gets edited to name the winner.

Once the decision is in, [`issues/26-sandbox-vendor-impl.md`](../issues/26-sandbox-vendor-impl.md) is unblocked and the production adapter ships.
