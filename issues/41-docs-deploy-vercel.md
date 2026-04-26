# Docs: deploy to Vercel

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

`docs/deploy/vercel.md` — step-by-step deployment guide for the api-gateway + web app on Vercel Fluid Compute. Per TECH_SPEC §M2: "Deployment guides earn their place because the open-source positioning is hollow without them."

Required sections:

- **Prereqs** — Vercel account, Postgres (Vercel Postgres or Neon), domain, Anthropic key, GitHub App, sandbox vendor (#26).
- **Required env vars** — table referencing `apps/api-gateway/src/env.ts` shape, with which are required vs optional vs Vercel-provided.
- **Wiring** — `vercel.json` snippet for the api-gateway + web app; how to wire Vercel Cron Triggers to `/internal/cron/tick` (replaces self-host crontab).
- **Secrets** — how to set them via Vercel CLI / dashboard; `CRON_INTERNAL_TOKEN` rotation guidance.
- **Gotchas** — Fluid Compute time limits (long-running agent loop turns are bounded); each runTurn must complete in <90s on Vercel hobby tier, <900s on enterprise; documented yielding pattern handles this.
- **Verification checklist** — clean machine, follow steps, succeed at the M1 fix-failing-test scenario via the deployed URL.

See TECH_SPEC §M2 ("Deployment guides"), §7.4 (configuration matrix).

## Acceptance criteria

- [ ] `docs/deploy/vercel.md` exists with all required sections.
- [ ] All env vars listed in the doc match `apps/api-gateway/src/env.ts` exactly (parity test: a script in `tools/` that diffs the doc table vs the env schema; CI step optional).
- [ ] Verified by Arman or a contributor running the doc on a clean Vercel account; sign-off recorded in the doc's footer.
- [ ] Cross-linked from the repo's top-level README.

## Blocked by

- `27-better-auth-full.md`
- `28-github-app.md`
- `26-sandbox-vendor-impl.md`

## User stories addressed

- 38 (deploy on Vercel Fluid Compute)
- 42 (deployment choice)
