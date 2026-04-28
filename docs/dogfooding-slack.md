# Dogfooding: Slack chat-bot

This is the procedure for running the Slack chat-bot end-to-end against
a real Slack workspace + a real model + a real sandbox. It's the
"first hello-world Slack message" runbook — once you've done this once,
the repeat path is just `pnpm dev` two terminals.

The Slack chat-bot is `apps/chat-bot/`. It receives Slack webhooks,
proxies them into the api-gateway as new runs (or follow-up messages
in mapped threads), and bridges agent events back into the thread.

Status as of `428fae0`: every wiring step below is type-checked and
unit-tested. The single un-verified step is the Slack→workspace HTTP
round-trip, which needs Slack credentials in `.env`. Run through this
doc once on a test workspace and report back what works / breaks.

---

## Prerequisite checklist

| | What | Notes |
|---|---|---|
| ☐ | A test Slack workspace you own | Free tier is fine; don't dogfood in your real team's workspace until the bot stops embarrassing itself |
| ☐ | A Slack App in that workspace | api.slack.com/apps → Create New App → "From scratch" |
| ☐ | App's Bot Token (xoxb-…) and Signing Secret | OAuth & Permissions → Bot Token; Basic Information → Signing Secret |
| ☐ | App scopes added: `app_mentions:read`, `chat:write`, `channels:history`, `groups:history`, `im:history`, `mpim:history` | OAuth & Permissions → Scopes |
| ☐ | App's Event Subscriptions enabled with `app_mention` + `message.channels` (or `message.groups` if private) | Event Subscriptions panel; the URL field is where ngrok lands |
| ☐ | App installed to your test workspace | Install App tab → Install |
| ☐ | A Zuno org + an `org_admin` user | Created via `POST /api/auth/sign-up/email` then `POST /api/auth/organization/create` against the api-gateway |
| ☐ | A service-account API key for the chat-bot, with `metadata.orgId` set to your org's UUID | Issued by an `org_admin` via `POST /api/auth/api-key` (Better Auth's apiKey plugin) |
| ☐ | An Anthropic API key (or OpenAI / Vertex) in the api-gateway's `.env` | `MODEL_API_KEY` |
| ☐ | Org-level secrets seeded if the agent needs to clone private repos: `GH_TOKEN`, optionally `GIT_AUTHOR_NAME` / `GIT_AUTHOR_EMAIL` | `POST /api/secrets` |
| ☐ | `RUN_REAL_VENDOR=1 pnpm test:vendors` passes (Daytona conformance baseline) | Skip this if you're running on `SANDBOX_KIND=local-docker` instead of Daytona |

---

## Setup

```sh
# Workspace install
pnpm install

# Boot Postgres (and Langfuse, if compose runs it). Override file picks
# up local-only services if present.
docker compose -f infra/docker-compose.yml -f infra/docker-compose.override.yml up -d

# Apply migrations (the api-gateway will also do this on startup, but
# running explicitly catches schema errors before the server tries to
# bind a port).
pnpm --filter @zuno/storage exec drizzle-kit migrate

# Configure env. The api-gateway reads workspace-root .env; the
# chat-bot reads its OWN .env at apps/chat-bot/.env. Two files.
cp apps/chat-bot/.env.example apps/chat-bot/.env
$EDITOR .env                       # SLACK_BOT_TOKEN... no, that's chat-bot
$EDITOR apps/chat-bot/.env

# Terminal 1: gateway
pnpm --filter @zuno/api-gateway dev
# → "zuno api-gateway listening on :8080"

# Terminal 2: chat-bot
pnpm --filter @zuno/chat-bot dev
# → "zuno chat-bot listening on :8081 | configured org=… | gateway=…"

# Terminal 3: ngrok tunnel so Slack can reach the chat-bot
ngrok http 8081
# → forwarded URL: https://abc123.ngrok-free.app

# Update the Slack App's Event Subscriptions URL to:
#   https://abc123.ngrok-free.app/slack/events
# Click "Verify" in the Slack app config — should turn green.

# Seed org secrets (for cloning private repos in your dogfooding tasks):
curl -X POST http://localhost:8080/api/secrets \
  -H "authorization: Bearer <your-org-admin-bearer>" \
  -H "content-type: application/json" \
  -d '{"name": "GH_TOKEN", "value": "ghp_..."}'

# In Slack, invite the bot to a test channel:
#   /invite @zuno

# First mention:
#   @zuno Clone https://github.com/sindresorhus/is-online and tell me what it does.
```

---

## Expected first run

A successful run posts in this order:

1. `▶ Started run \`<sessionId>\`. Live updates here.` — within ~1s of
   the @-mention.
2. Typing dot ("zuno is working…") appears.
3. `> {"command":"git clone https://github.com/sindresorhus/is-online ..."}`
   — first bash tool call.
4. `🛠 tool: ✓ <tail of stdout>` — bash command finished.
5. (Possibly more bash calls: `cat`, `ls`, etc., each posting a `>`
   prefix and a `🛠` completion.)
6. Plain-text reply summarizing what the agent learned from the repo.
7. `✅ run completed`.

Total wall time: ~30–90s for a small repo, more for larger ones.
Typing dot stays warm throughout (auto-clears after ~10s if a turn
takes longer than that without emitting any other event).

---

## Sandbox lifecycle (#50/#51)

The agent's working copy lives across turns now. Important to internalize
because the Daytona dashboard's view of "what's running" and the agent's
view of "is my filesystem still here" diverge over time:

- **First @-mention with no tool call** ("hello", "explain this concept")
  → ZERO Daytona spend. Session lands in `workspace_state='none'`.
- **First @-mention with a sandbox-touching tool** (bash/read/write/
  edit/glob/fetch) → ONE working copy provisioned lazily on that tool
  call. State: `active`. Visible as a running sandbox in Daytona.
- **Run completes** → state flips to `idle`. Sandbox keeps running.
- **5 minutes idle** (`WORKSPACE_IDLE_TIMEOUT_MS`) → janitor pauses the
  sandbox. State: `paused`. Daytona shows "stopped". Filesystem
  preserved.
- **24 hours idle** (`WORKSPACE_ARCHIVE_TIMEOUT_MS`) → janitor archives
  to cost-effective object storage. State: `archived`. The
  `archive_ref` column carries the vendor-side handle.
- **7 days idle** (`WORKSPACE_DESTROY_TIMEOUT_MS`) → janitor destroys
  the working copy. State: `destroyed`. Conversation context still in
  `messages` table.

Reply in a thread at any point and the agent picks up where it left off:

- `paused` → resumed via `daytona.start` (typically <2s)
- `archived` → restored via the archive ref (slower; hundreds of MB to
  GB of filesystem state to rehydrate)
- `destroyed` → fresh sandbox, agent re-reads conversation history,
  user perceives a slight cold-start delay but no lost context

Override the thresholds via env (workspace-root `.env`):

```sh
WORKSPACE_IDLE_TIMEOUT_MS=600000      # 10 min instead of 5
WORKSPACE_ARCHIVE_TIMEOUT_MS=43200000 # 12 hr instead of 24
WORKSPACE_DESTROY_TIMEOUT_MS=259200000 # 3 days instead of 7
```

Lower values save money; higher values reduce cold-start tax.
`local-docker` deployments don't have an archive primitive — the
janitor collapses paused → archived → destroyed into paused → destroyed
when it sees `unsupported_operation`.

`agent.run.lifecycle` events with `{ op, durationMs, success }` payload
fire on every transition. Bridge ignores them (UI noise), but the
Langfuse trace + dashboard surface them so we have measured numbers
for cold-start / pause / resume / archive / restore.

## Common failure modes

### "Bot doesn't reply at all"

Most likely the Slack→chat-bot path is broken upstream of any bridge
logic.

- Check the ngrok URL is current and points at the chat-bot's port.
- Check Slack App → Event Subscriptions → Verified is green. If you
  changed the ngrok URL, re-verify.
- Check `SLACK_SIGNING_SECRET` matches what's in Slack's Basic
  Information panel. The Chat SDK rejects unverified webhooks silently
  on signing-secret mismatch.
- Check the bot has the required scopes (see prerequisite table).
- Check the chat-bot terminal — every webhook hit should log something.
  No log line means the request never landed.

### "Bot replies 'Failed to map thread → session'"

The session got created in the gateway but the FK on
`chat_thread_session_map.session_id → agent_sessions.id` rejected the
write. Almost always means migrations didn't apply.

- `pnpm --filter @zuno/storage exec drizzle-kit migrate` again.
- `psql $DATABASE_URL -c '\d chat_thread_session_map'` should show the
  table; if it doesn't, migration 0008 didn't run.

### "Run starts but immediately fails 'sandbox_unrecoverable'"

Sandbox provisioning failed. Two flavors:

- **`SANDBOX_KIND=local-docker`**: Docker daemon not running, or the
  base image (`node:22-bookworm` by default) hasn't pulled. `docker
  pull node:22-bookworm` first.
- **`SANDBOX_KIND=daytona`**: Daytona API key invalid, account out of
  quota, or `DAYTONA_NETWORK_ALLOWLIST` blocks the agent's first git
  clone. Verify with `RUN_REAL_VENDOR=1 pnpm test:vendors` — if that
  passes, the issue is workspace-specific (allowlist, image, quotas).

### "Agent clones repo but 'Permission denied' on git push"

`GH_TOKEN` either isn't seeded or is scoped for the wrong repo.

- `curl http://localhost:8080/api/secrets -H "authorization: Bearer
  <admin>"` — should list `GH_TOKEN`.
- Check the token's scopes on github.com → Settings → Developer
  settings → Personal access tokens → the token. Needs `repo` scope
  for private repos, `public_repo` for public.
- `SANDBOX_ENV_PASSTHROUGH` must be EMPTY or NOT contain `GH_TOKEN` —
  the env passthrough is a strict allowlist; org_secrets feeds the
  sandbox separately. (Mixing them risks shadowing.)

### "Agent runs forever, no progress posts in the thread"

The bridge isn't subscribing or it's subscribing but events aren't
flowing.

- Open Langfuse (port 3000 if running compose-default). Find the trace
  for the session id from the "Started run" message. If turns are
  happening there but the thread is silent, the bridge's
  `subscribeEvents` call is hung — check the chat-bot logs for
  `[bridge slack:…]` lines.
- The typing indicator should fire within seconds. If it doesn't, the
  thread.startTyping call is failing — check the bot's Slack scopes
  include `chat:write`.

### "Run completes but bot never posts the result"

The bridge ran, the agent emitted `agent.run.completed`, but the post
function failed. Two flavors:

- Slack rate limit on the channel. Wait ~30s and retry the @-mention.
- The chat-bot was restarted while the run was in progress. The bridge
  runs in-process; restart loses the subscription. The session in the
  gateway is still completed and visible at `/agent/runs/:id`, but the
  thread won't auto-recover. M3 work to make bridges resumable from a
  persisted cursor is tracked separately.

---

## What this verifies vs. what tests cover

The Vercel Chat SDK's webhook handler + Slack signature verification
are NOT tested in our suite — we trust the SDK. This dogfooding
procedure is the only thing that exercises that path.

What IS unit/integration tested:

- `@zuno/chat-bot-glue` event → ThreadPost mapping (18 specs).
- `chat_thread_session_map` storage methods (5 conformance specs).
- `GatewayClient` auth header + body shape (5 specs against a fake
  fetch).
- POST `/agent/runs` accepts service-account actors (1 e2e spec).
- Memory layer 1 + 2a (11 unit + 4 e2e specs) — the bot can write to
  user/org memory through the agent's `memory` tool.

So: webhook signature, retry semantics, real Block Kit rendering,
multi-user attribution, and resumable bridges are the things this
procedure is the regression test for. Capture screenshots of failures
when reporting back.
