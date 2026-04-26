# Self-hosted deploy

Run the entire Zuno platform on a single Linux/macOS host with NO paid third-party SaaS dependencies (except an Anthropic / OpenAI API key for the model — and you can swap in a local LLM if you really want zero paid deps).

This is the path the open-source positioning leans on. Everything else (Vercel / Cloudflare / AWS) is a convenience.

## Prereqs

- Linux (Ubuntu 22.04+ tested) or macOS host with:
  - Docker 24+ (for the M1 sandbox driver and the local Postgres + Langfuse stack).
  - Node 22+.
  - pnpm 9+ (`npm i -g pnpm`).
- 16 GB RAM minimum (8 for sandbox base images + working copies, 4 for Postgres, 4 for the gateway).
- An Anthropic API key (or OpenAI). For zero-paid setups, swap to a local Ollama LLM via `MODEL_PROVIDER=openai` + `OPENAI_BASE_URL=http://localhost:11434/v1` + a compatible Ollama model — slower and lower-quality but works.
- (Optional) GitHub App registered per [`docs/integrations/github-app.md`](../integrations/github-app.md) — required for cloning private repos. For public-only repo testing the unauthenticated `git clone` path works.

## Sandbox

`SANDBOX_KIND=local-docker` is the M1 driver and remains the self-host default. M2's vendor adapters (#26) are optional; self-hosters typically prefer the local Docker driver for full control.

**[TBD: M2 #26 sandbox vendor decision]** — once Daytona or Sprites is chosen, this doc gains a section showing how self-host can also run the vendor's open-source SDK locally if available. For now: stick with `local-docker`.

## Auth

`@zuno/auth` runs Better Auth with email/password sign-up + organization plugin + apiKey plugin. SSO is M3.

For single-user installs you can also enable `ZUNO_DEV_AUTH_BYPASS=true` in dev only — every non-empty bearer resolves to the dev-user identity. Convenient for solo CLI use; do NOT enable this in production.

## Required env vars

Same shape as [Vercel](./vercel.md) etc. Copy `.env.example` to `.env` and fill in:

```sh
# .env
DATABASE_URL=postgres://postgres:postgres@localhost:5432/zuno
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
BETTER_AUTH_URL=http://localhost:8080
MODEL_PROVIDER=anthropic
MODEL_ID=claude-sonnet-4-5-20250929
MODEL_API_KEY=sk-ant-...
SANDBOX_KIND=local-docker
SANDBOX_BASE_IMAGE=node:22-bookworm
CRON_INTERNAL_TOKEN=$(openssl rand -base64 32)
PORT=8080
# Optional:
LANGFUSE_HOST=http://localhost:3001
LANGFUSE_PUBLIC_KEY=<pk-from-langfuse-ui>
LANGFUSE_SECRET_KEY=<sk-from-langfuse-ui>
```

## Bring up the stack

```sh
# 1. Install
pnpm install

# 2. Start Postgres + Langfuse
docker compose -f infra/docker-compose.yml up -d

# 3. Generate Better Auth schema (one time, or after BA version bump)
pnpm gen:auth-schema

# 4. Apply all migrations
pnpm --filter @zuno/storage db:migrate

# 5. Boot the api-gateway + worker
pnpm --filter @zuno/api-gateway dev
```

The api-gateway listens on `localhost:8080`. The in-process worker polls Postgres on a 1s tick, so cron isn't needed (the M1 default).

## Cron driver (alternative)

If you'd prefer the same cron-driven worker pattern as Vercel/Cloudflare/Lambda — useful for systemd-managed deployments where you don't want a long-lived Node process — see the bundled `manage-schedules-self-hosted` skill (M2 #36 lands this; until then, see the inline notes in `apps/api-gateway/src/worker.ts`). The host-side `crontab` line is:

```cron
* * * * * curl -fsS -H "x-zuno-internal-token: $CRON_INTERNAL_TOKEN" http://localhost:8080/internal/cron/tick
```

## Observability

Langfuse self-hosted runs in `infra/docker-compose.yml`. Open `http://localhost:3001`, create a project, paste the public + secret keys into `.env`. Traces appear in the dashboard within seconds of the first agent run.

To skip Langfuse entirely (truly minimal install): leave `LANGFUSE_HOST` unset; the observability seam is no-op without it.

## Process management

Three options:

### systemd (Linux production)

```ini
# /etc/systemd/system/zuno-gateway.service
[Unit]
Description=Zuno api-gateway
After=network.target docker.service postgresql.service

[Service]
Type=simple
User=zuno
WorkingDirectory=/opt/zuno
EnvironmentFile=/etc/zuno/.env
ExecStart=/usr/bin/pnpm --filter @zuno/api-gateway start
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

### Docker Compose (anywhere)

Extend `infra/docker-compose.yml` with a `gateway:` service that builds from the repo's Dockerfile. M2 #26 work will likely include a sample `gateway.Dockerfile`.

### pm2 (development / macOS)

`pm2 start "pnpm --filter @zuno/api-gateway start" --name zuno`.

## Verification

```sh
curl http://localhost:8080/healthz   # {"ok": true}

# Sign up:
curl http://localhost:8080/api/auth/sign-up/email \
  -H 'content-type: application/json' \
  -d '{"email":"you@example.com","password":"<32+ char password>","name":"You"}'

# Create an org:
curl http://localhost:8080/api/auth/organization/create \
  -H 'content-type: application/json' \
  -H "Cookie: <session cookie from above>" \
  -d '{"name":"My Org","slug":"my-org"}'

# CLI run:
export ZUNO_API_URL=http://localhost:8080
export ZUNO_AUTH_TOKEN=<session-token>
zuno run "fix the failing test in foo.test.js" --repo https://github.com/your/repo
```

Final `[done]` marks success. Check `http://localhost:3001` for the Langfuse trace.

## Sign-off

**Verified on Linux:** [TBD]
**Verified on macOS:** [TBD]
