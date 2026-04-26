# Web chat: fork `vercel/ai-chatbot` and adapt to our REST + SSE

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Per TECH_SPEC §M2 explicit guidance: "Fork the official Vercel AI Chatbot template (`vercel/ai-chatbot`) and adapt to our REST + SSE event stream. Don't build chat UI from scratch."

Imports the upstream template into `apps/web/` with a clear `UPSTREAM.md` documenting the snapshot SHA + how to re-pull. Adapts:

- **Data layer.** The template uses Drizzle against its own message schema; our `messages` table is already AI SDK `UIMessage`-shaped (per M1 #01). Replace the template's `getMessages` / `appendMessage` with our `@zuno/storage` Postgres adapter — should be near-zero conversion.
- **Built-in agent.** The template ships with `streamText` server-side; replace with a thin proxy that calls `POST /agent/runs` and consumes `/agent/runs/:id/events` SSE. The web app does NOT call the model directly.
- **Auth.** Plug Better Auth (per #27) into the template's auth scaffolding (it ships with NextAuth; swap for Better Auth).
- **Branding.** Drop the demo branding; minimal Zuno-branded chrome.

See TECH_SPEC §M2 "Web chat — fork the official Vercel AI Chatbot template", §5.2 (REST endpoints), §5.3 (SSE format).

## Acceptance criteria

- [ ] `apps/web/` boots locally; `pnpm --filter @zuno/web dev` opens a working chat surface at `http://localhost:3000`.
- [ ] `apps/web/UPSTREAM.md` records: upstream SHA at fork point, what we changed (auth, data layer, agent), how to merge upstream updates.
- [ ] First message in a new conversation calls `POST /agent/runs`; subsequent messages POST to `/agent/runs/:id/messages`.
- [ ] SSE events render in real-time: token streaming for assistant messages, tool-call lines, completion.
- [ ] Better Auth wired (login flow works against the OIDC provider used by #27).
- [ ] All existing M1 e2e scenarios continue to pass (no API-shape changes from #22 needed).
- [ ] Manual demo: paste the M1 fix-failing-test prompt into web chat, watch live event stream, see the run complete.

## Blocked by

- `22-api-gateway-workspace-provisioning.md`
- `27-better-auth-full.md`

## User stories addressed

- 1 (talk to agent — web alt to Slack)
- 5 (live progress)
- 7 (interrupt mid-run)
- 38 (deploy on Vercel Fluid Compute / Cloudflare Workers — web app must be serverless-portable)
