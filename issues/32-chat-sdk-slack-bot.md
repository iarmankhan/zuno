# apps/chat-bot: Slack via Vercel Chat SDK

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The Slack surface. New deployable `apps/chat-bot` (Next.js or standalone Node) wrapping Vercel Chat SDK with the Slack adapter. Plus a glue package `@zuno/chat-bot-glue` that maps Storage events → Chat SDK threads and bridges Chat SDK messages → `POST /agent/runs`.

Per TECH_SPEC §M2 "Slack via Vercel Chat SDK":

- **Thread mapping.** New `chat_thread_session_map` table (added in #21's storage scope OR landed alongside this ticket — see acceptance) joins `(platform, threadId)` ↔ `sessionId`. First mention in a thread creates a session; replies post to the same thread; agent events for that session render back into the thread.
- **JSX cards for plan view.** When `agent.plan.updated` fires, the bot posts/updates a card showing checkbox progress. Vercel Chat SDK's JSX card primitive.
- **`dedupeTtlMs` tuning** for hours-long sessions — Chat SDK's default TTL is too short for our hours-long runs; set to ~6 hours.
- **Bot identity.** Posts as the Zuno bot user (Slack App's identity); replies in-thread for any agent event with `sessionId` mapped to the thread.
- **Slash-command + @-mention triggers.** `/zuno <task>` or `@zuno <task>` in a channel starts a run; thread replies feed the existing run.

See TECH_SPEC §M2 "Slack via Vercel Chat SDK", §6 (event taxonomy), §"UI surfaces" in PRD.

## Acceptance criteria

- [ ] New deployable `apps/chat-bot/` boots, connects to Slack via the App's tokens, listens for `app_mention` and `/zuno`.
- [ ] New package `@zuno/chat-bot-glue` exposes `bridgeEventsToThread({ sessionId, threadRef })` consuming `Storage.subscribeEvents` and posting Chat SDK messages.
- [ ] `chat_thread_session_map` table + storage methods (`mapThread`, `getSessionForThread`); add to storage conformance suite.
- [ ] First @mention in a channel creates a session; subsequent replies in the thread post user messages to that session via `POST /agent/runs/:id/messages`.
- [ ] `agent.message.completed`, `agent.tool.completed`, `agent.run.completed/failed` render as thread replies with appropriate JSX.
- [ ] `agent.plan.updated` upserts a single JSX card per session showing checkbox progress.
- [ ] Smoke test against a real Slack workspace (gated by env): a 2-minute happy-path round trip.
- [ ] `docs/integrations/slack.md` exists (covered by #45).

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`
- `22-api-gateway-workspace-provisioning.md`
- `27-better-auth-full.md`

## User stories addressed

- 1 (talk to agent in Slack)
- 5 (live progress on plan view)
- 7 (interrupt the agent mid-run)
- 31 (deliver output to Slack thread)
