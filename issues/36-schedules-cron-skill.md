# Schedules: cron tick + manage-schedules-self-hosted skill

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Real implementation of the scheduling primitives. The M1 `/internal/cron/tick` route is a stub returning ok; M2 makes it actually fire due schedules. Plus a bundled skill `manage-schedules-self-hosted` that documents the self-host cron-driver pattern.

Per TECH_SPEC §M2 "Schedules: `schedules` table, `manage-schedules-self-hosted` skill, internal `/internal/cron/tick` endpoint. Service-account-only identity. Auto-pause after 3 fails. Output destinations."

- **Storage methods are already in interface** (`createSchedule`, `getSchedule`, `listDueSchedules`, `markScheduleFired`, `pauseSchedule`); this ticket lands the Postgres impls + conformance.
- **`/internal/cron/tick`** (existing route, M1 stub): accepts the constant-time-compared internal token, calls `Storage.listDueSchedules(now)`, for each due schedule creates a session as the schedule's service account, posts the schedule's `promptTemplate` as the first user message, calls `markScheduleFired(id, nextRunAt)`. Failures increment `fail_count`; ≥3 → `pauseSchedule(id, reason)`.
- **Service-account-only identity.** Schedules MUST have `serviceAccountId` set; runs created by the cron tick carry `actor.kind = 'service_account'`. User-actor schedules are rejected at creation.
- **Output destinations.** Schedule has an `outputDestination` JSONB describing where to deliver: `{ kind: 'slack', channel: '#alerts' }` or `{ kind: 'pr_comment', repo: '...', pr: 123 }`. The agent loop's final-message hook posts there. M2 implements only Slack + PR-comment kinds; email/Linear are M3.
- **Bundled skill** `manage-schedules-self-hosted` documents how to drive `/internal/cron/tick` from a self-hosted environment without Vercel Cron Triggers (e.g., a host-side `crontab` line, or a GitHub Action).

See TECH_SPEC §M2 ("Schedules"), §3.1 (`Storage` schedule methods), §4.3 (`schedules` table), §"Scheduling and inbound triggers" in PRD.

## Acceptance criteria

- [ ] All five schedule storage methods implemented in postgres.ts; conformance suite covers create/getDue/markFired/pause + auto-pause-after-3-fails invariant.
- [ ] `POST /internal/cron/tick` (with valid internal token): scans for due schedules, creates a session per due schedule, posts the prompt as service-account actor, calls `markScheduleFired` with the next run time per cron expr.
- [ ] User-actor schedule creation is rejected at the storage layer (`invariant_violation`).
- [ ] Output-destination dispatch: a schedule with `{ kind: 'slack', channel: '#x' }` posts the agent's final message to that channel via the chat-bot's webhook integration.
- [ ] Auto-pause: a schedule with 3 consecutive `agent.run.failed` events is auto-paused; an `agent.run.warning` event names the reason.
- [ ] Bundled skill `org-active-skills/manage-schedules-self-hosted/SKILL.md` exists; documents the self-host driver patterns (system cron, GitHub Action, kubernetes CronJob).
- [ ] `docs/integrations/` updated with a schedules section noting Vercel Cron Triggers vs Cloudflare Cron Triggers vs self-host options.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`
- `27-better-auth-full.md`
- `32-chat-sdk-slack-bot.md`

## User stories addressed

- 12 (convert a successful run into a recurring scheduled run)
- 20 (org admin creates service account for nightly work)
- 21 (scope service-account permissions)
- 29 (scheduled service account fires on cron and runs stored prompt)
- 31 (deliver output to configured destination)
- 32 (auto-pause after 3 fails)
- 33 (scheduled runs subject to budgets)
