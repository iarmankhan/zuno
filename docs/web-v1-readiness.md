# Web V1 Readiness

## TL;DR

The API surface needed for a web v1 is stable enough to build against now: run creation, run listing/detail, SSE event replay, follow-up messages, cancellation, org secrets, and org-curated memory are all implemented in [`apps/api-gateway/src/routes.ts`](/Users/arman/Development/somethings/zuno/apps/api-gateway/src/routes.ts:1). The gateway team owns the REST + SSE contract, the auth team owns Better Auth wiring in [`packages/auth/src`](/Users/arman/Development/somethings/zuno/packages/auth/src/index.ts:1), and the web team can treat message/event rendering as stable at the `UIMessage.parts` / `AgentEvent` layer. What is still moving is calibration and polish around agent behavior, not the core transport contract.

## API Endpoints

All routes below are defined in [`apps/api-gateway/src/routes.ts`](/Users/arman/Development/somethings/zuno/apps/api-gateway/src/routes.ts:1).

### `GET /healthz`

- Auth: none
- Response: `{ "ok": true }`
- Errors: none expected beyond transport/server failure

### `GET|POST /api/auth/*`

- Auth: handled by Better Auth itself
- Handler: delegated directly to `betterAuth.handler(...)`
- Source: [`apps/api-gateway/src/routes.ts`](/Users/arman/Development/somethings/zuno/apps/api-gateway/src/routes.ts:116), [`packages/auth/src/better-auth-instance.ts`](/Users/arman/Development/somethings/zuno/packages/auth/src/better-auth-instance.ts:1)
- Web guidance:
  - Treat Better Auth as the source of truth for sign-in, sign-up, org membership, and API-key issuance.
  - The gateway does not wrap or normalize Better Auth responses.

### `POST /agent/runs`

- Auth: required
  - `Authorization: Bearer <session-token-or-api-key>`
  - or `x-zuno-internal-token` for internal callers
- Request body:
  ```json
  {
    "prompt": "string, required",
    "iterationBudget": 123,
    "attachedEnvironment": {
      "kind": "direct-system",
      "sandboxRef": "string"
    }
  }
  ```
- Validation:
  - `prompt`: non-empty string
  - `iterationBudget`: positive int, max `5000`
  - `attachedEnvironment`: optional, currently only `direct-system`
- Response:
  ```json
  {
    "sessionId": "uuid",
    "runUrl": "https://.../agent/runs/:id",
    "eventsUrl": "https://.../agent/runs/:id/events"
  }
  ```
- Errors:
  - `400 { error: "invalid_input", reason }`
  - `401 { error, reason }` for invalid/missing auth
  - `500 { error: "storage_failed", reason }`
  - attached-env bind failures may return `400 invalid_input` or `500 sandbox_failed|storage_failed`

### `GET /agent/runs`

- Auth: required, user actor only
- Query:
  - `limit` optional, default `25`
- Response:
  ```json
  {
    "runs": [
      {
        "id": "uuid",
        "state": { "kind": "running" },
        "startedAt": "iso-date",
        "endedAt": "iso-date|null",
        "endReason": "string|null"
      }
    ]
  }
  ```
- Errors:
  - `401 { error, reason }`
  - `403 { error: "forbidden", reason: "list requires user actor" }`
  - `500 { error: "storage_failed", reason }`

### `GET /agent/runs/:id`

- Auth: required
- Response:
  ```json
  {
    "session": {
      "id": "uuid",
      "state": { "kind": "running" },
      "startedAt": "iso-date",
      "endedAt": "iso-date|null",
      "endReason": "string|null"
    },
    "messages": [
      {
        "id": "uuid",
        "role": "user|assistant|system",
        "parts": []
      }
    ]
  }
  ```
- Errors:
  - `401 { error, reason }`
  - `404 { error: "not_found" }`

### `GET /agent/runs/:id/events`

- Auth: required
- Transport: Server-Sent Events
- Query:
  - `after=<sequence>` optional replay cursor
- SSE frame shape:
  ```text
  id: 42
  event: agent.message.completed
  data: {"messageId":"...","role":"assistant","text":"..."}
  ```
- Errors:
  - auth failure returns normal JSON `401` before stream starts
- Replay semantics:
  - `?after=N` resumes strictly after sequence `N`
  - source of truth is the append-only `events` table, not in-memory worker state

### `POST /agent/runs/:id/messages`

- Auth: required
- Request body:
  ```json
  { "content": "string, required" }
  ```
- Response:
  ```json
  { "messageId": "uuid" }
  ```
- Side effects:
  - appends a new user message
  - flips session state back to `running`
  - bumps lifecycle `last_activity_at`
- Errors:
  - `400 { error: "invalid_input", reason }`
  - `401 { error, reason }`
  - `500 { error: "storage_failed", reason }`

### `POST /agent/runs/:id/cancel`

- Auth: required
- Request body: none
- Response:
  ```json
  { "ok": true }
  ```
- Behavior:
  - sets session state to `failed` with reason `cancelled_by_user`
- Errors:
  - `401 { error, reason }`
  - `500 { error: "storage_failed", reason }`

### `POST /api/secrets`

- Auth: required, user actor + `org_admin`
- Request body:
  ```json
  { "name": "UPPERCASE_ENV_NAME", "value": "secret string" }
  ```
- Validation:
  - `name` must match `^[A-Z][A-Z0-9_]{0,63}$`
- Response:
  ```json
  { "ok": true }
  ```
- Errors:
  - `400 invalid_input`
  - `403 forbidden` for service-account callers or non-admin users
  - `409 conflict`
  - `503 unavailable` if secret encryption is not configured
  - `500 storage_failed`

### `GET /api/secrets`

- Auth: required, user actor + `org_admin`
- Response:
  ```json
  { "names": ["GH_TOKEN", "INTERNAL_API_KEY"] }
  ```
- Secret values are never returned

### `DELETE /api/secrets`

- Auth: required, user actor + `org_admin`
- Request body:
  ```json
  { "name": "UPPERCASE_ENV_NAME" }
  ```
- Response:
  ```json
  { "ok": true }
  ```

### `POST /memory/org`

- Auth: required, user actor + `org_admin`
- Request body:
  ```json
  { "content": "string, 1..2000 chars" }
  ```
- Response:
  ```json
  { "id": "uuid", "charCount": 123 }
  ```

### `GET /memory/org`

- Auth: required, user actor + `org_admin`
- Response:
  ```json
  {
    "entries": [
      {
        "id": "uuid",
        "content": "string",
        "charCount": 123,
        "source": "admin|promoted_draft|user",
        "hitCount": 0,
        "createdAt": "iso-date",
        "updatedAt": "iso-date"
      }
    ]
  }
  ```

### `DELETE /memory/org/:id`

- Auth: required, user actor + `org_admin`
- Response:
  ```json
  { "ok": true }
  ```

### `POST /internal/cron/tick`

- Auth: internal token only via `x-zuno-internal-token`
- Response:
  ```json
  { "ok": true }
  ```
- Purpose:
  - lifecycle janitor backup trigger
- Web guidance:
  - not a browser-facing endpoint

## Error Envelope

The gateway is not fully normalized to a single problem-details schema. The stable pattern in code is:

- JSON failures use:
  ```json
  { "error": "string", "reason": "string?" }
  ```
- Common status mappings:
  - `400`: `invalid_input`
  - `401`: auth failures such as `invalid_token`
  - `403`: `forbidden`
  - `404`: `not_found`
  - `409`: `conflict`
  - `503`: `unavailable`
  - `500`: `storage_failed` or `sandbox_failed`

Web should branch on `error` first, then surface `reason` as developer-readable detail.

## Event Stream Contract

Event kinds are defined in [`packages/shared/src/events.ts`](/Users/arman/Development/somethings/zuno/packages/shared/src/events.ts:1). The current stable set is:

- `agent.run.created`
- `agent.turn.started`
- `agent.message.token`
- `agent.message.completed`
- `agent.tool.called`
- `agent.tool.completed`
- `agent.subagent.dispatched`
- `agent.subagent.completed`
- `agent.plan.updated`
- `agent.run.waiting_on_children`
- `agent.run.warning`
- `agent.run.cost_update`
- `agent.run.completed`
- `agent.run.split`
- `agent.run.failed`
- `agent.run.lifecycle`

SSE transport shape comes from [`apps/api-gateway/src/routes.ts`](/Users/arman/Development/somethings/zuno/apps/api-gateway/src/routes.ts:221):

- `id:` is the monotonic per-session event sequence
- `event:` is the exact `AgentEvent.kind`
- `data:` is the JSON payload only, not a wrapper object

Reconnect/replay semantics:

- Decision 8 in [HANDOFF.md](/Users/arman/Development/somethings/zuno/HANDOFF.md:113) is implemented as append-only event persistence plus `?after=N` replay.
- A reconnecting client should keep the last seen `id` and reopen `/agent/runs/:id/events?after=<lastSeen>`
- Replayed events are read from storage, so web does not need its own catch-up buffer

Web rendering guidance:

- `agent.message.token` is optional for v1 UI polish; `agent.message.completed` is the durable unit
- `agent.run.completed` is terminal metadata, not necessarily a second chat bubble
- `agent.run.failed` should render the failure reason distinctly from assistant prose

## Auth Model

Auth behavior is implemented in [`packages/auth/src/index.ts`](/Users/arman/Development/somethings/zuno/packages/auth/src/index.ts:1) and Better Auth setup lives in [`packages/auth/src/better-auth-instance.ts`](/Users/arman/Development/somethings/zuno/packages/auth/src/better-auth-instance.ts:1).

Current code-backed model:

- Better Auth plugins in use:
  - `bearer()`
  - `organization()`
  - `apiKey({ enableMetadata: true })`
- SSO is **not** wired in current code. `HANDOFF.md` still describes SSO as an architectural decision, but the concrete Better Auth instance currently does not install the SSO plugin. Web should not assume SSO endpoints exist yet.

How web should authenticate:

- Browser/user path:
  - use Better Auth against `/api/auth/*`
  - session bearer tokens are accepted by the gateway
  - the gateway resolves the user’s `activeOrganizationId` from Better Auth session data
- Service-account path:
  - API keys map to `service_account` identities
  - intended for automation, chat-bot, schedules, and backend integrations
  - not a browser-session mechanism

`DEV_AUTH_BYPASS` behavior:

- Environment variable: `ZUNO_DEV_AUTH_BYPASS`
- When set to `'true'`, any non-empty bearer token authenticates as a hardcoded dev `org_admin` user
- This is a dev-only escape hatch and should never be used by the web app outside local development

Role model caveat:

- The auth package is still in “M2 trust-the-user mode” for most operations
- Session bearer auth resolves users as `org_admin` today
- Only a few admin endpoints actually enforce `org_admin` checks

## Storage Shape The Web Will Care About

Storage types are defined in [`packages/storage/src/interface/index.ts`](/Users/arman/Development/somethings/zuno/packages/storage/src/interface/index.ts:1), with physical tables in [`packages/storage/src/impl/schema.ts`](/Users/arman/Development/somethings/zuno/packages/storage/src/impl/schema.ts:1).

Read-side shapes relevant to web:

### Sessions

- Table: `agent_sessions`
- Read model:
  - `id`
  - `orgId`
  - `actor`
  - `parentSessionId`
  - `workspaceId`
  - `workingCopyId`
  - `state`
  - `iterationBudget`
  - `iterationsUsed`
  - `tokenBudgetUsd`
  - `heartbeatAt`
  - `startedAt`
  - `endedAt`
  - `endReason`
  - `workspaceState`
  - `lastActivityAt`
  - `archiveRef`

### Messages

- Table: `messages`
- Stored as AI SDK v6 `UIMessage`
- Key fields:
  - `id`
  - `sessionId`
  - `role`
  - `parts`
  - `attachments`
  - `tokenCountIn`
  - `tokenCountOut`
  - timestamps

### Events

- Table: `events`
- Key fields:
  - `sessionId`
  - monotonic `sequence`
  - `kind`
  - `payload`
  - `createdAt`

### Tasks / Sub-agents

- Table: `tasks`
- Web-relevant fields:
  - `parentSessionId`
  - `childSessionId`
  - `brief`
  - `status`
  - `artifactPath`
  - `oneLineNote`
  - `attemptCount`

### Workspaces / Working Copies

- Tables:
  - `workspaces`
  - `working_copies`
- Web-relevant fields:
  - workspace: `sandboxKind`, `sandboxRef`, `status`, `lastUsedAt`
  - working copy: `sessionId`, `branchName`, `status`, `destroyedAt`

### Memory

- Tables:
  - `user_memory_entries`
  - `org_memory_entries`
  - `org_memory_drafts`
- Web v1 mainly needs:
  - org memory list/create/delete
  - draft tables exist but the review UI is not ready yet

### Secrets

- Table: `org_secrets`
- Web only ever sees secret names, never values after write

### Thread Mapping

- Table exists behind storage methods `mapThread` / `getSessionForThread`
- Used by chat integrations, not primary web UI

## Multi-turn Ordering And Message Rendering

Message parts are validated at the storage boundary in [`packages/storage/src/impl/mappers.ts`](/Users/arman/Development/somethings/zuno/packages/storage/src/impl/mappers.ts:112). The stable v6 part variants currently used by Zuno are:

- `text`
- `reasoning`
- `dynamic-tool`
- `source-url`
- `file`
- `step-start`

Dynamic tool shape:

- `type: "dynamic-tool"`
- `toolName`
- `toolCallId`
- `state`
  - `input-streaming`
  - `input-available`
  - `output-available`
  - `output-error`
- `input`
- `output?`
- `errorText?`

Important rendering rules:

- The agent loop emits runtime tool calls as `dynamic-tool`, not `tool-${name}` typed parts
- Tool invocations are first persisted in `input-available`, then flipped in place to `output-available` or `output-error`
- The web UI should render these as progressive tool cards rather than flattening them into plain text

Reference implementations:

- Task-level example: [evals/tasks/clone-and-readme/README.md](/Users/arman/Development/somethings/zuno/evals/tasks/clone-and-readme/README.md:1)
- Chat-thread projection example: [`packages/chat-bot-glue/src/index.ts`](/Users/arman/Development/somethings/zuno/packages/chat-bot-glue/src/index.ts:1)

Ordering guidance:

- Treat `messages` as the durable chat history
- Treat `events` as the live/replay stream for incremental UI
- When reconnecting mid-run, rebuild current UI state from `messages`, then apply replayed `events` after the last seen sequence

## What Is Not In V1

- Drafts review UI
  - Memory/skill draft promotion is M3 work
  - Tables exist; product surface does not
- Plan view
  - plan update events exist (`agent.plan.updated`)
  - full web plan-management surface is not stabilized yet
- Schedule UI
  - schedule storage exists
  - end-user schedule authoring/review surface is not ready in v1
- Org/member governance UI
  - auth is still effectively trust-the-user for most gateway paths
  - real RBAC/governance is later work
- Attached-environment / direct-system UI
  - attached mode exists in the API for `direct-system`
  - this is not a supported end-user web flow in v1

## Known Gotchas

- AI SDK v6 migration changed persisted message-part shape.
  - Older v4-style tool parts are not compatible with current read-time validation.
  - Fresh dev DBs are the expected path.
- `dynamic-tool` is the only runtime tool part Zuno emits.
  - If the web team assumes typed `tool-foo` parts, tool rendering will break.
- `agent.message.completed` is the chat content source of truth.
  - `agent.run.completed` is terminal metadata, not a second assistant reply.
- `multi-turn-followup` currently has a deterministic regression in evals after the v6 migration.
  - The scorer expected exactly 2 assistant messages and observed 4.
  - Treat this as an eval/task-calibration issue, not a web-contract change.
- Better Auth SSO is not wired in current code.
  - If the web team needs SSO buttons in v1, that is new work, not a hidden existing capability.
- Admin routes are real, but broader user-role enforcement is not.
  - Today’s gateway trusts authenticated users more than a final multi-tenant governance model should.
