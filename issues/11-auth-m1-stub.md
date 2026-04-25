# Auth M1 stub: hardcoded user + service-account API-key check

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A minimal v0 of `@zuno/auth` that returns a hardcoded single-tenant identity for any incoming session token (development only — replaced by full Better Auth in M2). The `authenticate` and `authorize` functions return `ok` with a fixed user/org. `canAccessRepo` returns `ok(true)` unconditionally.

The interesting bit is the service-account API-key check used by the internal cron tick endpoint: it validates the `X-Zuno-Internal-Token` header against `CRON_INTERNAL_TOKEN` env in constant time.

See TECH_SPEC §3a.1 (concrete module shape), §9 M1 scope (auth minimal v0).

## Acceptance criteria

- [ ] `authenticate(token)` returns a hardcoded `Identity` (`kind: 'user'`, fixed userId/orgId, role `org_admin`) for any non-empty token; `Result.err({ kind: 'invalid_token' })` for empty.
- [ ] `authorize` always returns `{ allow: true, reason: 'm1-stub' }`.
- [ ] `canAccessRepo` returns `ok(true)`.
- [ ] A separate `verifyInternalToken(headerValue, env)` helper does a constant-time compare against `CRON_INTERNAL_TOKEN`; mismatched tokens return `Result.err`.
- [ ] Tests cover: missing header → reject, wrong header → reject, correct header → ok.
- [ ] M1 stub clearly documented as "single-tenant only; M2 replaces with Better Auth" via JSDoc on the public functions.

## Blocked by

None — can start immediately.

## User stories addressed

- 8 (agent commits as identified bot — partially; full identity is M2)
