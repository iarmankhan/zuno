# Releasing Zuno

Zuno's 14 public packages publish to npmjs.com under the `@zuno-ai/*` scope. This document is the canonical playbook for cutting a release.

> Reading this for the first time? Skip to [First-time setup](#first-time-setup). For day-to-day releases, [Routine release](#routine-release).

## TL;DR

```bash
# Add a changeset for any change that needs a version bump
pnpm changeset

# Push to main — GitHub Actions opens a "Version Packages" PR
git push

# Merge the PR — GitHub Actions publishes to npm, tags, and creates a GitHub Release
```

That's it. The rest of this doc is what happens behind the scenes and how to release locally when CI is unavailable.

## First-time setup

### 1. Reserve `@zuno-ai` on npm

The scope must exist before `@zuno-ai/*` publishes work. One-time:

1. Sign in at https://www.npmjs.com.
2. Create the `@zuno-ai` organization (free for OSS): https://www.npmjs.com/org/create.
3. Add at least one maintainer who'll cut releases.

### 2. Generate an npm automation token

Used by GitHub Actions to publish on merge of "Version Packages" PRs.

1. https://www.npmjs.com/settings/<your-user>/tokens → Generate → "Automation" token.
2. Copy the token. (You'll only see it once.)

### 3. Add the token to the GitHub repo

1. https://github.com/iarmankhan/zuno/settings/secrets/actions → New repository secret.
2. Name: `NPM_TOKEN`. Value: the token from step 2.

### 4. Verify the workflow

A push to `main` after this should trigger `.github/workflows/release.yml`. With no pending changesets it does nothing (no-op). With pending changesets it opens a "Version Packages" PR.

## Routine release

### Adding a changeset

Any commit that should bump a version needs a changeset. Run interactively:

```bash
pnpm changeset
```

You'll be prompted for the affected packages and bump level (patch / minor / major). It writes a markdown file under `.changeset/`. Commit it alongside your code.

All public Zuno packages are in `fixed` mode (`.changeset/config.json`) — they version together. So a changeset that touches `@zuno-ai/agent-loop` will also bump every other public package to the same new version.

### CI flow

On every push to `main`, `release.yml` runs `changesets/action@v1`:

- **Pending changesets, no Version Packages PR open:** opens a PR titled "chore: version packages" that bumps every fixed package's `version` and consumes the `.changeset/*.md` files.
- **Version Packages PR merged into `main`:** runs `pnpm release:publish` — builds dist/, calls `pnpm publish -r --access public --provenance`, pushes git tags, and creates a GitHub Release per package.

`--provenance` attaches a [signed npm attestation](https://docs.npmjs.com/generating-provenance-statements) linking each tarball back to this exact Actions run. Consumers can verify the chain on the npm package page.

### Manual / local release (escape hatch)

If CI is broken, you have an npm automation token, and you need to ship:

```bash
# 1. Apply pending changesets to package versions + CHANGELOG.md
pnpm changeset version

# 2. Sanity check — dry-run shows everything that would publish
pnpm release:dry

# 3. Publish for real
NPM_TOKEN=<your-token> pnpm release:publish

# 4. Tag and push
pnpm changeset tag
git push --follow-tags
```

`pnpm release:dry` and `pnpm release:publish` are defined in the root `package.json`. They both build dist/ first, then call `pnpm publish -r`. The `-r` is recursive across the workspace; non-publishable packages (`apps/*`, `packages/tooling/*`) are skipped automatically because they're `private: true`.

## Versioning policy

- **Patch (`0.1.x`):** bug fixes, doc-only, internal refactors with no API change.
- **Minor (`0.x.0`):** additive API surface, non-breaking behavioural changes.
- **Major (`x.0.0`):** breaking API changes. Pre-1.0 (current state): minor bumps are allowed to break, but flag clearly in the changeset body.

All public packages are kept in lockstep via `fixed` mode. The reasoning is in `.changeset/config.json`: consumers always install one coherent set, and we never have to think about cross-package version compat. The trade-off is that every change bumps every version; the size budget of the harness keeps that cheap.

## What gets published

The 14 packages listed under `fixed` in `.changeset/config.json`:

```
@zuno-ai/sdk
@zuno-ai/agent-loop
@zuno-ai/ai-sdk-stream
@zuno-ai/auth
@zuno-ai/chat-bot-glue
@zuno-ai/memory
@zuno-ai/observability
@zuno-ai/sandbox
@zuno-ai/sandbox-daytona
@zuno-ai/sandbox-direct-system
@zuno-ai/sandbox-local-docker
@zuno-ai/shared
@zuno-ai/skills
@zuno-ai/storage
```

Apps (`apps/api-gateway`, `apps/chat-bot`, `apps/cli`) and internal tooling (`packages/tooling/*`) stay `private: true` and are excluded from publishing.

Each published package's `publishConfig` overrides `main`/`exports` to point at `dist/` (the built output), so workspace dev keeps reading raw TS via the unchanged `main: "./src/index.ts"` while consumers get the built ESM.

## Yanking a release

If you publish something broken:

```bash
# Within 72 hours of publish, you can unpublish:
npm unpublish @zuno-ai/sdk@0.1.0

# After 72 hours, only deprecation works:
npm deprecate @zuno-ai/sdk@0.1.0 "broken — install 0.1.1 instead"
```

Then ship a fixed patch via the normal changeset flow.

## References

- [Changesets docs](https://github.com/changesets/changesets)
- [npm provenance](https://docs.npmjs.com/generating-provenance-statements)
- [npm scope ownership](https://docs.npmjs.com/about-organization-scopes-and-packages)
