# Org secrets + env passthrough into the sandbox

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — why this exists

The harness must not know what git is, what GitHub is, or what any specific third-party service is. But the agent inside the sandbox often needs **credentials** — to clone a private repo, to publish to an internal npm registry, to call an internal HTTP API. The platform's job is to make those credentials available to the agent's `bash` environment without learning what they're for.

This ticket adds a generic, encrypted-at-rest secret store at the org level + a deterministic env-injection path through the sandbox. It replaces what would have been the GitHub-App-shaped integration (#28, deleted) with a mechanism that works for any provider — GitHub, GitLab, Bitbucket, npm, AWS, custom internal — without harness code changes.

## What to build

A new `@zuno/secrets` capability inside `@zuno/storage` (or its own small concrete module if it grows; start in `@zuno/storage`):

### Storage layer

New table `org_secrets`:

```
org_id          uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE
name            text NOT NULL                              -- e.g. 'GH_TOKEN', 'GIT_AUTHOR_EMAIL'
value_encrypted bytea NOT NULL                             -- AES-256-GCM ciphertext + iv + tag
created_at      timestamptz NOT NULL DEFAULT now()
created_by      uuid NOT NULL REFERENCES users(id)
updated_at      timestamptz NOT NULL DEFAULT now()
deleted_at      timestamptz
PRIMARY KEY (org_id, name) WHERE deleted_at IS NULL
```

Validation: `name` matches `^[A-Z][A-Z0-9_]{0,63}$` (POSIX env-var-naming), enforced via Zod at the boundary. Reject lowercase, leading digits, special chars.

New `Storage` methods:

```ts
setOrgSecret(input: { orgId; name; value; createdBy }): Promise<Result<void, StorageError>>;
getOrgSecrets(orgId: OrgId): Promise<Result<Record<string, string>, StorageError>>;
listOrgSecretNames(orgId: OrgId): Promise<Result<readonly string[], StorageError>>;
removeOrgSecret(orgId: OrgId, name: string): Promise<Result<void, StorageError>>;
```

`getOrgSecrets` decrypts in-process and returns plaintext map. `listOrgSecretNames` returns names only (for admin UIs that should never see values).

### Encryption

- AES-256-GCM via `node:crypto`. 12-byte iv. 16-byte authentication tag.
- Key from env: `ZUNO_SECRET_ENCRYPTION_KEY` (32-byte hex, 64 chars). Required at gateway boot when org_secrets is being used; optional otherwise (so dev/PoC without secrets still works).
- Stored format: `iv (12) || ciphertext || tag (16)` as a single `bytea`.
- Key rotation is out of scope for v1 (filed in `FOLLOW_UPS.md` after this lands; the env-only key is acceptable for M2 single-tenant; multi-tenant gets per-org keys in M3).

### Sandbox interface change

`Sandbox.CreateWorkingCopyInput` gains:

```ts
readonly env?: Record<string, string>;
```

`@zuno/sandbox-local-docker.createWorkingCopy` builds `-e KEY=VALUE` flags for each entry and passes them to `docker run`. The values are opaque to the sandbox; nothing knows what `GH_TOKEN` is for.

### Gateway flow at session start

In `apps/api-gateway/src/routes.ts` (the `POST /agent/runs` handler from #22):

1. `const orgSecrets = await storage.getOrgSecrets(orgId)` — fetch from DB.
2. `const passthrough = pickPassthrough(process.env, env.SANDBOX_ENV_PASSTHROUGH)` — for dev / single-user mode where the gateway operator wants to forward selected vars from the gateway's own env. `SANDBOX_ENV_PASSTHROUGH` is a comma-separated allowlist (e.g. `GH_TOKEN,GIT_AUTHOR_EMAIL`). Only the named keys are forwarded.
3. Merge: `const env = { ...passthrough, ...orgSecrets }` — org secrets override passthrough on conflict (DB wins).
4. Pass merged map to `sandbox.createWorkingCopy({ branchName, env })`.

### Admin endpoints (M2 minimal — full UI is M3)

In the api-gateway routes:

- `POST /api/secrets` (org admin only) — body `{ name, value }`. 201 on success.
- `GET /api/secrets` (org admin only) — returns `{ names: string[] }`. Never returns values over HTTP.
- `DELETE /api/secrets/:name` (org admin only) — soft delete.

Permission: org-admin-or-higher only. Service accounts cannot manage secrets in M2 (M3 may relax this with explicit grants).

### Conformance + tests

- Unit tests for encryption roundtrip (encrypt → store → decrypt → compare).
- Storage conformance suite gains `runSecretsConformance(factory)` covering the four methods + dedupe-by-name + soft-delete behavior.
- Integration test in api-gateway: set a secret via `POST /api/secrets`, run a session, agent calls `bash echo $SECRET_NAME`, assert the value matches.

## Acceptance criteria

- [ ] `0005_org_secrets.sql` migration adds the table with the unique-by-name constraint and the FK to organizations.
- [ ] `Storage.{setOrgSecret, getOrgSecrets, listOrgSecretNames, removeOrgSecret}` ship in `@zuno/storage` interface + Postgres impl + conformance.
- [ ] AES-256-GCM encryption verified by a roundtrip test; ciphertext format is the documented `iv || ct || tag`.
- [ ] `Sandbox.CreateWorkingCopyInput.env` exists; `@zuno/sandbox-local-docker` honors it via `docker run -e`.
- [ ] `POST /agent/runs` fetches + merges org secrets and `SANDBOX_ENV_PASSTHROUGH`, injects into the working copy.
- [ ] Three admin endpoints (`POST /api/secrets`, `GET /api/secrets`, `DELETE /api/secrets/:name`) ship with org-admin auth.
- [ ] Integration test: write `TEST_TOKEN=hunter2` via the admin endpoint, kick a run, agent's first `bash echo $TEST_TOKEN` returns `hunter2`.
- [ ] Name-validation matrix: lowercase, leading digit, special chars all rejected with a clear 400.
- [ ] `ZUNO_SECRET_ENCRYPTION_KEY` is documented in env config + `docs/integrations/secrets.md` (added to #45).

## Blocked by

- `21-storage-workspaces-working-copies-memory.md` (storage interface + Postgres patterns)
- `27-better-auth-full.md` (org-admin role enforcement on the admin endpoints)

## Notes on private-repo cloning specifically

Once this lands, the recipe for "agent clones a private GitHub repo" is:

1. Org admin sets `GH_TOKEN` via `POST /api/secrets`.
2. User runs `zuno run "Clone https://github.com/myorg/myrepo and fix the failing test"`.
3. The agent's first `bash` call is something like `git clone https://x-access-token:${GH_TOKEN}@github.com/myorg/myrepo.git .` (the agent figures this out from the prompt + standard git conventions; can be guided by a `git-clone` skill if desired).
4. Subsequent commits/pushes work because `GH_TOKEN` is in the env.

For bot-identity commits: org admin also sets `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL` via the same mechanism. Git picks these up natively.

For GitHub-App-minted short-lived tokens (rather than a long-lived PAT): a customer can ship a skill `mint-github-app-token.md` that uses bash + curl + jwt to call GitHub's API and write the resulting installation token to the env. The platform doesn't ship this skill — it's a customer-side optimization, not a platform feature.

## User stories addressed

- 8 (commit/push as identified bot user) — via env-set git author vars
- 11 (access the same private repos I have access to) — via env-set credentials
- 19 (org admin sees what's been happening) — admin endpoints support secret name listing for audit
- 21 (org admin scopes service-account permissions) — secrets are org-level, not user-leakable
