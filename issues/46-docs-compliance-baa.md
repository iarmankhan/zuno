# Docs: compliance + per-provider BAA

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Extend `docs/COMPLIANCE.md` with a per-provider BAA confirmation matrix. Per TECH_SPEC §M2 "BAA confirmed for every third-party in the request path: Anthropic (or Vertex), sandbox vendor, AWS infra. Documented in `docs/COMPLIANCE.md`."

Required sections:

- **In-scope providers** — table listing every third-party in the request path. Columns: provider, role (model / sandbox / infra / observability / chat), BAA available (yes/no/enterprise-tier-only), BAA artifact location (linked to a private docs repo or contract id), confirmed-by, confirmed-at.
- **Excluded providers** — any third-party we adopted but which is NOT in the PHI request path (e.g., Langfuse if traces are scrubbed) explicitly marked as such with rationale.
- **Sandbox vendor** — the winning vendor from #25 with BAA confirmation copy-pasted in or linked.
- **Customer-facing summary** — one paragraph stating which deployment topologies (Hosted SaaS / dedicated cloud / self-hosted) carry which BAA story.
- **Renewal cadence** — annual review checklist for each BAA.

This complements (does not replace) the existing decision section landed by #25.

See TECH_SPEC §M2 ("BAA confirmed"), §"Auth + access" / "Deployment topology" sections, PRD user story 41.

## Acceptance criteria

- [ ] `docs/COMPLIANCE.md` extended with the matrix and all required sections.
- [ ] Every third-party listed in `docs/integrations/` appears in the matrix (cross-reference test: a script in `tools/` that diffs the two — optional).
- [ ] Customer-facing summary section exists and is plain-language.
- [ ] Annual-renewal checklist with named owners.

## Blocked by

- `25-sandbox-vendor-poc.md`
- `45-docs-integrations.md`

## User stories addressed

- 41 (BAA-covered third parties for healthcare customers)
- 42 (deployment choice tied to compliance posture)
