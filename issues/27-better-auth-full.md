# Auth: Better Auth (email/password + organization + api-key)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Replace the M1 dev-bypass stub in `@zuno/auth` with a real Better Auth integration. Multi-tenant from day one.

Wired plugins (M2 scope):

- **email/password auth** — Better Auth's built-in email-password provider. New users sign up with email + password; sessions are HTTP-only cookies (web) and bearer tokens for API.
- **organization plugin** — real `organizations`, `members` tables; user→org→role mapping; `Identity.orgId` derived from the org context the request was issued under.
- **api-key plugin** — service-account API keys; constant-time-compared at the request edge; `Identity.kind = 'service_account'` flows through the auth result.

**SSO (OIDC + Okta/Azure AD/Google Workspace federation) is deferred to M3.** PRD user story 27 (admin connects existing SSO) is descoped from M2; M2 cohort uses email/password.

`authenticate(token, opts)` swaps from the hardcoded dev identity to a real Better Auth session lookup. `authorize(actor, op, resource)` keeps the M1 always-allow contract for the M2 cohort (multi-tenant-but-trust-the-user); real RBAC is M3. `canAccessRepo` delegates to the GitHub App per #28.

Migration: drop the `dev_user / dev_org` sentinel rows; create real users/orgs via the Better Auth migration tooling. `ZUNO_DEV_AUTH_BYPASS=true` still works in dev to keep the M1 e2e scenarios green; production env requires real Better Auth.

See TECH_SPEC §3a.1 (`@zuno/auth`), §4.2 (Auth tables — Better Auth-managed), §M2 ("Auth full Better Auth, multi-tenant"), §"Auth" in PRD §Implementation Decisions.

## Acceptance criteria

- [ ] `@zuno/auth` exports `authenticate`, `authorize`, `canAccessRepo`, `verifyInternalToken` with the same signatures as M1; `ZUNO_DEV_AUTH_BYPASS=true` still works in dev but production env requires real Better Auth.
- [ ] Better Auth tables (`users`, `accounts`, `sessions`, `verifications`, `organizations`, `members`, `api_keys`) exist via Better Auth's migration runner; documented in `docs/integrations/better-auth.md` (#45).
- [ ] Email/password sign-up + sign-in flow works end-to-end in an integration test against testcontainers Postgres.
- [ ] api-key plugin: `POST /agent/runs` with `Authorization: Bearer zk_...` resolves to a service-account `Identity` and is rejected if the key is unknown.
- [ ] All M1 e2e scenarios (`tests/e2e/src/m1-dod.test.ts`) continue to pass; the dev-bypass path is gated by env.
- [ ] Unit tests for: invalid token → `Result.err({ kind: 'invalid_token' })`; expired session → `auth_revoked`; org context resolution from a multi-org member.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`

## User stories addressed

- 19 (org admin sees usage)
- 20 (service account for nightly work)
- 21 (scoped service-account permissions — at least the kind=service_account discrimination)
- 40 (data segregated per customer org)

**Deferred to M3:** user story 27 (existing SSO federation).
