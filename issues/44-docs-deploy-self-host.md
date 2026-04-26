# Docs: self-hosted deploy (single Postgres + your machine)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

`docs/deploy/self-host.md` — step-by-step guide for running the entire platform on a single Postgres + a single machine, with NO paid third-party SaaS dependencies.

Per PRD user story 37: "As a self-hoster, I want to run the entire platform on a single Postgres + my own machine without paid third-party SaaS dependencies, so that I retain control of my data."

Required sections:

- **Prereqs** — Linux/macOS host with Docker, Postgres 16, Node 22, an Anthropic API key (the only paid dep that's currently unavoidable; document OpenAI/local-LLM alternatives).
- **Sandbox** — `SANDBOX_KIND=local-docker` (M1 driver) is the self-host default; the M2 vendor adapters from #26 are optional.
- **Auth** — Better Auth in self-host mode without an external IdP: enable email-password OR a dev-mode bypass for single-user installs.
- **Cron** — host-side `crontab` line driving `/internal/cron/tick` per the `manage-schedules-self-hosted` skill from #36.
- **Observability** — Langfuse self-hosted Docker stack (already in `infra/docker-compose.yml`); document how to skip Langfuse entirely for the truly minimal install.
- **Required env vars** — table; self-host-specific defaults documented.
- **Process management** — `systemd` unit OR `pm2` OR Docker Compose for the api-gateway + worker.
- **Verification checklist** — M1 fix-failing-test via `localhost:8080`; CLI from the same host.

See TECH_SPEC §M2 ("Deployment guides"), §7.2 (Customer self-hosted), PRD §"Open-source / engineering quality".

## Acceptance criteria

- [ ] `docs/deploy/self-host.md` exists with all sections.
- [ ] Zero references to paid SaaS-only dependencies in the required path; all alternatives documented.
- [ ] env-var parity with `apps/api-gateway/src/env.ts`.
- [ ] Verified on a clean Linux VM and a clean macOS dev machine; sign-off in footer.
- [ ] Cross-linked from README; this is the doc the open-source positioning leans on.

## Blocked by

- `27-better-auth-full.md`
- `28-github-app.md`
- `36-schedules-cron-skill.md`

## User stories addressed

- 37 (self-host on single Postgres + own machine)
- 42 (deployment choice — self-hosted)
