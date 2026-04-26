# Deploy on Vercel

Deploy Zuno's api-gateway + web app on Vercel Fluid Compute. This is the most ergonomic deployment topology for getting started, especially if you already use Vercel for your stack.

## Prereqs

- Vercel account (Pro plan or higher recommended for the function-execution time limits Zuno needs).
- Postgres — Vercel Postgres or [Neon](https://neon.tech) work; any managed Postgres 16+ does.
- Domain (Vercel-issued or your own).
- Anthropic API key (or other model provider — see [`docs/integrations/`](../integrations/)).
- GitHub App registered for Zuno per [`docs/integrations/github-app.md`](../integrations/github-app.md).
- Sandbox vendor account: **[TBD: M2 #26 sandbox vendor decision pending]** — Daytona OR Sprites depending on the PoC outcome (`docs/sandbox-vendor-poc.md`). Until #26 lands, the only sandbox available is `local-docker` which won't work on Vercel (Fluid Compute doesn't expose a Docker daemon).

## Required env vars

Set via Vercel Dashboard → Project Settings → Environment Variables, or via `vercel env add`. All of these are validated by `apps/api-gateway/src/env.ts`.

| Var | Required | Description |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string. |
| `BETTER_AUTH_SECRET` | yes | ≥ 32 random bytes (use `openssl rand -base64 32`). |
| `BETTER_AUTH_URL` | yes | Public base URL of the deployed gateway (e.g. `https://zuno.acme.com`). |
| `MODEL_PROVIDER` | no | `anthropic` (default) / `anthropic-vertex` / `gemini-vertex` / `openai`. |
| `MODEL_ID` | yes | Provider-specific model id (e.g. `claude-sonnet-4-5-20250929`). |
| `MODEL_API_KEY` | yes for anthropic/openai | Provider API key. |
| `GCP_PROJECT` / `GCP_LOCATION` / `GCP_SERVICE_ACCOUNT_KEY` | yes for vertex providers | GCP creds. |
| `OPENAI_BASE_URL` / `OPENAI_ORG_ID` | optional | Azure OpenAI / proxies. |
| `SANDBOX_KIND` | yes | **[TBD: #26]** — `daytona` or `sprites` once chosen. |
| `SANDBOX_BASE_IMAGE` | no | Default `node:22-bookworm`. Vendor-specific reference per #26. |
| `CRON_INTERNAL_TOKEN` | yes | ≥ 32 random bytes; gates `/internal/cron/tick`. |
| `LANGFUSE_HOST` / `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | optional | Tracing. Omit to disable. |
| `ZUNO_DEV_AUTH_BYPASS` | no | DO NOT set in production. Local-dev only. |
| `PORT` | no | Default 8080; Vercel sets this for you. |

## Wiring

`vercel.json` for the api-gateway:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "buildCommand": "pnpm --filter @zuno/api-gateway build",
  "outputDirectory": "apps/api-gateway/dist",
  "framework": null,
  "functions": {
    "apps/api-gateway/dist/server.js": {
      "memory": 1024,
      "maxDuration": 300
    }
  },
  "crons": [
    {
      "path": "/internal/cron/tick",
      "schedule": "* * * * *"
    }
  ]
}
```

The `crons` entry replaces the M2 self-host crontab — Vercel hits `/internal/cron/tick` every minute. The route's `verifyInternalToken` constant-time-compares against `CRON_INTERNAL_TOKEN`; Vercel injects the standard `Authorization: Bearer $VERCEL_OIDC_TOKEN` header, which we ignore in favor of `x-zuno-internal-token`. Set the `x-zuno-internal-token` header explicitly via Vercel's Cron header customization.

## Secrets

```sh
vercel env add BETTER_AUTH_SECRET production
# paste 32+ random bytes
vercel env add CRON_INTERNAL_TOKEN production
# paste 32+ random bytes
# ...repeat for the rest
```

Rotate `BETTER_AUTH_SECRET` and `CRON_INTERNAL_TOKEN` annually. Rotation rolls active sessions; Better Auth's session-revocation API can be called proactively if needed.

## Gotchas

- **Function execution time limits.** Vercel's hobby tier is 10s, Pro is 5 min, Enterprise is 15 min. Zuno's per-turn `runTurn` should complete in well under 60s for typical Anthropic calls; long-running sessions span many turns via the worker yielding pattern. The `maxDuration: 300` above gives 5-min headroom per Pro-tier invocation.
- **Cold starts.** First request after idle adds ~500ms. Acceptable for the agent loop, irrelevant for SSE (warm by then).
- **Postgres connection pooling.** Use Vercel Postgres's pooled URL (not direct) to avoid exhausting connection limits across concurrent function invocations.
- **No long-running worker.** The api-gateway's in-process worker (M1) can run on Vercel because each function invocation IS the worker tick. The Vercel Cron above drives it.
- **SSE timeout.** The `/agent/runs/:id/events` SSE stream can run up to `maxDuration`. Long-running clients need to reconnect with `?after=<seq>` after disconnect (CLI handles this).

## Verification

After deploy:

1. `curl https://your-zuno.example.com/healthz` → `{"ok": true}`.
2. Sign up via `POST https://your-zuno.example.com/api/auth/sign-up/email`.
3. Create an org via `POST /api/auth/organization/create`.
4. From the CLI:
   ```sh
   export ZUNO_API_URL=https://your-zuno.example.com
   export ZUNO_AUTH_TOKEN=<session-token-from-signup>
   zuno run "fix the failing test in foo.test.js" --repo https://github.com/your-org/your-repo
   ```
5. Watch the SSE event stream; final `[done]` marks success.

## Sign-off

**Verified:** [TBD] — sign here after running the verification on a clean Vercel project.
