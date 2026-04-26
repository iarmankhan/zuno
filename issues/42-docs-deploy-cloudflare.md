# Docs: deploy to Cloudflare

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

`docs/deploy/cloudflare.md` — step-by-step deployment guide for Cloudflare Workers (api-gateway) + Cloudflare Pages or Workers (web app), with explicit handling of Cloudflare's "no long-running workers" constraint.

Per TECH_SPEC §M2: "Cloudflare Workers' lack of long-running workers means the cron has to come from Cron Triggers; serverless deployments need the agent loop's yielding pattern."

Required sections:

- **Prereqs** — Cloudflare account, Workers paid plan (for D1 and longer execution), Postgres (Hyperdrive proxying to a real Postgres or Neon), Anthropic key, GitHub App, sandbox vendor.
- **Required env vars** — same table as #41 with Cloudflare-specific notes (e.g., `wrangler.toml` secrets vs `vars`).
- **Wiring** — `wrangler.toml` snippet; Hyperdrive setup; **Cron Triggers** wiring `/internal/cron/tick` (replaces Vercel Cron); the agent loop's per-turn invocation model fits Workers' execution-time cap (CPU time bounds — verify each turn under that ceiling; the yielding pattern handles long sessions).
- **Worker for the worker loop** — Cloudflare's Workers don't have always-on processes; the api-gateway's M1 in-process worker becomes a Durable Object OR is replaced entirely by Cron-driven turn execution. Document the choice.
- **Secrets** — `wrangler secret put` flow.
- **Gotchas** — request body size, Postgres connection patterns under the V8 isolate model, sandbox vendor connectivity from Cloudflare egress.
- **Verification checklist** — M1 fix-failing-test scenario via the deployed URL.

See TECH_SPEC §M2, §7.4 (configuration matrix), §"Architecture" in PRD ("Serverless-portable from day 1").

## Acceptance criteria

- [ ] `docs/deploy/cloudflare.md` exists with all sections.
- [ ] The doc explicitly addresses the worker-loop replacement (Durable Object OR cron-driven; pick one and document the choice).
- [ ] env-var parity with `apps/api-gateway/src/env.ts`.
- [ ] Verified on a clean Cloudflare account; sign-off in footer.
- [ ] Cross-linked from README.

## Blocked by

- `27-better-auth-full.md`
- `28-github-app.md`
- `26-sandbox-vendor-impl.md`

## User stories addressed

- 38 (deploy on Cloudflare Workers)
- 42 (deployment choice)
