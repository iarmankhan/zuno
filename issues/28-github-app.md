# GitHub App: installation + token rotation + bot-identity commits

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The GitHub integration that lets the agent clone private repos, push branches, and commit as a clearly identified bot. Adds a `@zuno/github-app` package and the installation handshake to the api-gateway.

Per TECH_SPEC §M2 "GitHub App":

- **Installation flow** — admin installs the Zuno GitHub App into their org; the api-gateway exposes `GET /github/install` (redirect) + `GET /github/callback` (stores the installation under the requesting org).
- **Token TTL = 1 hour, proactive refresh at 50 min.** A worker refreshes installation tokens before expiry; the agent loop never sees a 401 due to expiry.
- **Bot-identity commits.** When the agent commits, the author is the GitHub App's bot user (e.g., `Zuno Agent <bot@zuno.example>`); when pushing, the bot's installation token is used.
- **`canAccessRepo(actor, repoId)` delegation.** `@zuno/auth` calls into `@zuno/github-app` to check whether the actor's underlying user has the relevant repo permission via the installation; result is cached for 60s in-process.
- **Webhook receiver** is M3+; M2 ships only the install + token-refresh + commit-author paths.

See TECH_SPEC §M2 ("GitHub App"), §3a.1 (`canAccessRepo`), §4.3 (no GH-specific tables required for M2 — credentials stored under the org).

## Acceptance criteria

- [ ] New package `@zuno/github-app` with `installApp`, `getInstallationToken`, `commitAndPush`, `canAccessRepo` exported.
- [ ] GitHub App registered in dev (manifest committed under `infra/github-app-manifest.yaml`); install flow on `/github/install` works against a test org.
- [ ] Installation tokens persist (encrypted at rest under the org row) and refresh via a worker tick on a 50-min cadence.
- [ ] `canAccessRepo` cache hit-rate ≥80% in a soak test; cache invalidated on installation revoke.
- [ ] Bot-identity commits: an integration test pushes a commit, asserts the GitHub API reports the author as the bot user (verified via `git log` after pulling the pushed branch).
- [ ] Failure mode: app uninstalled → `Result.err({ kind: 'auth_revoked' })` from `canAccessRepo`; agent loop maps to `agent.run.failed { reason: 'auth_revoked' }`.
- [ ] `docs/integrations/github-app.md` exists (covered by #45).

## Blocked by

- `27-better-auth-full.md`

## User stories addressed

- 8 (commit/push as identified bot user)
- 11 (access same private repos I have access to)
- 26 (audit who did what)
