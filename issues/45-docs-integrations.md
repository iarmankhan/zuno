# Docs: integrations (one .md per third-party)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Per TECH_SPEC §M2 "Third-party setup guides — `docs/integrations/`": one `.md` per integration adopted by M2. Per the same section: "any new third-party we adopt at any milestone gets a setup doc as part of that milestone, not as cleanup later."

Files to create (or extend if already existing as scaffolding):

- `docs/integrations/anthropic.md`
- `docs/integrations/anthropic-vertex.md`
- `docs/integrations/gemini-vertex.md`
- `docs/integrations/openai.md`
- `docs/integrations/{daytona|sprites}.md` (winner from #25)
- `docs/integrations/github-app.md`
- `docs/integrations/better-auth.md`
- `docs/integrations/slack.md`
- `docs/integrations/langfuse.md`

Each doc covers:

- **Account creation** — link, plan tier required, paid vs free.
- **Env vars** — exact list referencing the gateway's `env.ts`.
- **Scopes / permissions** — what the integration needs (e.g., GitHub App permissions: contents:write, pull_requests:write, etc.).
- **Common errors** — the top 3-5 things that go wrong, with fixes.
- **BAA status** — if applicable, link to the provider's BAA + the Zuno-side notes.
- **Smoke test** — a 30-second verification step (e.g., for Anthropic: `curl https://api.anthropic.com/v1/messages -H "x-api-key: $KEY" ...`).

This is a META-issue covering 9 docs. Land them in a single PR; reviewers spot-check each.

See TECH_SPEC §M2 ("Third-party setup guides"), §11 (open items deferred to provider-selection).

## Acceptance criteria

- [ ] All 9 doc files exist (the sandbox vendor file uses the actual winner name).
- [ ] Each doc has all six sections (account, env vars, scopes, errors, BAA, smoke).
- [ ] All env-var lists match `apps/api-gateway/src/env.ts`.
- [ ] BAA-status notes are accurate per `docs/COMPLIANCE.md` (covered by #46).
- [ ] At least one engineer outside the original author successfully completes the smoke test for at least 3 of the 9 docs.
- [ ] Cross-linked from README and from each deploy doc (#41–#44).

## Blocked by

- `25-sandbox-vendor-poc.md`
- `27-better-auth-full.md`
- `28-github-app.md`
- `32-chat-sdk-slack-bot.md`
- `38-provider-anthropic-vertex.md`
- `39-provider-gemini-vertex.md`
- `40-provider-openai.md`

## User stories addressed

- 34 (read architecture + integrations in under an hour)
- 39 (CONTRIBUTING — know what belongs in harness vs skill vs plugin)
- 41 (BAA-covered third parties — referenced)
