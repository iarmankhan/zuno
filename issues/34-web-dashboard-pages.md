# Web dashboard: runs list + run detail + plan view

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Three pages added on top of the forked chat shell from #33. Per TECH_SPEC §M2 "Web app dashboard pages added on top of the forked chat shell: runs list, run detail (timeline of events), plan view."

- **`/runs` (runs list).** Server-component table backed by `GET /agent/runs` (the M1 `Storage.listSessionsForUser` route). Columns: id (linked), state (badge), startedAt, endedAt, endReason. Pagination via `limit` query param.
- **`/runs/:id` (run detail).** Two columns:
  - Left: the chat transcript (rendered from `messages` rows; reuses the chat-shell components from #33).
  - Right: a timeline of `events` rows for the session, grouped by turn. Each event renders with its `kind` + summary.
  - Live updates via the same `/events` SSE stream the chat surface uses.
- **`/runs/:id/plan` (plan view).** Reads `plan.md` from the working copy via a new `GET /agent/runs/:id/plan` route on the api-gateway (returns `{ content: string }`). Renders as markdown with checkbox toggles disabled (read-only in M2). Live-updates on `agent.plan.updated` events.

See TECH_SPEC §M2 (web app dashboard), §5.2 (REST endpoints — adds `/agent/runs/:id/plan`), §6 (events: `agent.plan.updated`).

## Acceptance criteria

- [ ] `/runs` page lists the current user's runs, paginated. Empty state has a "Start a run" CTA linking to the chat.
- [ ] `/runs/:id` renders transcript + timeline; SSE wired so a long-running session updates without refresh.
- [ ] `/runs/:id/plan` renders `plan.md`. Missing plan shows an empty-state with a hint that the agent hasn't written one yet.
- [ ] api-gateway: `GET /agent/runs/:id/plan` reads the plan from the working copy via `Sandbox.readFile`; missing file returns 404.
- [ ] Auth: pages require an authenticated user (Better Auth from #33); cross-org access denied.
- [ ] All three pages respect the Tailwind/shadcn setup the upstream template ships with.
- [ ] Smoke test: full flow — start a run from `/`, navigate to `/runs/:id`, watch live events, check `/plan` after the agent writes one.

## Blocked by

- `33-web-chat-fork.md`

## User stories addressed

- 5 (live progress on plan view)
- 19 (org admin sees usage)
- 49 (plan.md / journal.md visible)
