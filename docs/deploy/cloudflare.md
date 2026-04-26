# Deploy on Cloudflare

Deploy Zuno's api-gateway on Cloudflare Workers + the web app on Cloudflare Pages. Cloudflare's lack of long-running workers shapes the topology — the worker-loop becomes Cron-driven instead of always-on.

## Prereqs

- Cloudflare account, Workers paid plan (CPU time limits + Hyperdrive access).
- Postgres reachable from Cloudflare egress: Neon, Supabase, or your own Postgres exposed via Cloudflare Hyperdrive (recommended — pools connections at the edge).
- Domain (Cloudflare-managed or via CNAME).
- Anthropic API key (or other provider — see [`docs/integrations/`](../integrations/)).
- GitHub App registered per [`docs/integrations/github-app.md`](../integrations/github-app.md).
- Sandbox vendor: **[TBD: M2 #26 sandbox vendor decision pending]** — Daytona or Sprites must be reachable from Cloudflare egress and offer an HTTP API (not Docker daemon).

## Required env vars

Same shape as [Vercel](./vercel.md), set via `wrangler secret put` (sensitive) or `vars` in `wrangler.toml` (non-sensitive). All validated by `apps/api-gateway/src/env.ts`.

```toml
# wrangler.toml (excerpt)
name = "zuno-api-gateway"
main = "apps/api-gateway/dist/server.js"
compatibility_date = "2026-01-01"
compatibility_flags = ["nodejs_compat"]

[[hyperdrive]]
binding = "POSTGRES"
id = "<hyperdrive-id>"

[vars]
BETTER_AUTH_URL = "https://zuno.example.com"
MODEL_PROVIDER = "anthropic"
MODEL_ID = "claude-sonnet-4-5-20250929"
SANDBOX_KIND = "[TBD: #26]"

[triggers]
crons = ["* * * * *"]
```

The `[triggers].crons` line drives `/internal/cron/tick` every minute; Cloudflare Workers' `scheduled` event handler invokes the gateway's cron route.

## Worker-loop replacement (Cloudflare-specific)

Cloudflare Workers run for a maximum of **30 seconds CPU time** per request (paid tier; 10ms hobby). M1's in-process always-on worker doesn't fit. Two options:

- **Option A (recommended): Cron-driven turn execution.** The `[triggers].crons` minute tick + the existing `/internal/cron/tick` route together poll for due sessions and run one turn per cron firing. Long-running sessions span N cron ticks via the existing yielding pattern. Trade-off: per-turn latency floor of ~1 minute.
- **Option B: Durable Objects.** A single global `Worker` Durable Object holds the worker loop in memory across cron ticks. More responsive (sub-second turn pickup) but couples to Durable Objects pricing/quotas. M3 candidate if (A) latency proves unacceptable.

**Decision:** [TBD] — pick after first M2 deployment. M2 ships with (A) by default.

## Secrets

```sh
wrangler secret put BETTER_AUTH_SECRET
wrangler secret put CRON_INTERNAL_TOKEN
wrangler secret put MODEL_API_KEY
wrangler secret put DATABASE_URL  # if not using Hyperdrive binding
# ...etc
```

## Gotchas

- **CPU time vs wall time.** A `streamText` call to Anthropic with a slow generation can wall-time over the 30s CPU limit. Set `MODEL_ID` to a fast tier (Sonnet, not Opus) for production on Cloudflare; or use Hyperdrive for query latency wins.
- **No `node:` builtins outside `nodejs_compat`.** The `compatibility_flags = ["nodejs_compat"]` line is mandatory; without it `pg`, `node:crypto`, and Better Auth's pool fail.
- **Postgres connection patterns.** Workers V8 isolates start cold per region — use Hyperdrive bindings (`env.POSTGRES.connectionString`) instead of a hardcoded `DATABASE_URL` so Cloudflare pools across isolates.
- **Request body size.** Workers cap inbound POST bodies at 100 MB. Multimodal attachments (#35) over that need to land in S3-compatible storage, not the request body.
- **SSE timeouts.** Cloudflare's edge enforces a 100s response timeout for non-WebSocket connections. The `/agent/runs/:id/events` SSE stream needs `?after=<seq>` reconnects more often than on Vercel; CLI handles this.

## Verification

```sh
# After wrangler deploy:
curl https://zuno.example.workers.dev/healthz   # {"ok": true}
# Sign up, create org, then:
export ZUNO_API_URL=https://zuno.example.workers.dev
export ZUNO_AUTH_TOKEN=<session-token>
zuno run "fix the failing test" --repo https://github.com/your-org/your-repo
```

If the SSE stream stalls, check `wrangler tail` for the cron's per-tick output. Each tick should pick up the running session and emit one turn worth of events.

## Sign-off

**Verified:** [TBD] — sign here after running the verification on a clean Cloudflare account.
