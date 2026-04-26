# Multimodal: image/PDF parts in messages

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

End-to-end multimodal attachment support: a user attaches a screenshot or PDF; the message persists with the attachment; the agent's `read` tool can fetch it; the model gets the image/PDF part in its context.

Per TECH_SPEC §M2 "Multimodal: image/PDF parts in messages; harness `read` tool extends to attachments; chat surface adapters convert."

Pieces:

- **Storage shape.** `messages.experimental_attachments` is already AI SDK `UIMessage`-shaped (M1 #01); add a Postgres `attachments` table for binary blobs (or pointers to S3/Vercel Blob). `Storage.appendMessage` accepts `attachments: Attachment[]` and persists them.
- **Harness `read` tool.** Extends to accept a path that resolves to an attachment ID (e.g., `attachment://msg-123/0.png`); returns the binary as a base64-wrapped `ReadOutput` so the agent can route it back into the prompt.
- **Chat surface adapters.** The web chat (#33) and Slack bot (#32) accept attachments on input — Slack via `files` in the event payload, web via the upstream `useChat` hook's file upload — and convert to AI SDK attachment parts.
- **Model context.** When messages contain image/PDF parts, the AI SDK adapter (currently Anthropic via `@ai-sdk/anthropic`) passes them through. Validate against each provider's multimodal capability (Anthropic + Vertex Claude support images; Gemini supports both; OpenAI supports both).

See TECH_SPEC §M2 (Multimodal bullet), §3.1 (Storage `Attachment`), §2 (built-in tools — `read`).

## Acceptance criteria

- [ ] `attachments` table + storage methods (`putAttachment`, `getAttachment`); add to storage conformance.
- [ ] `Storage.appendMessage({ attachments })` persists; `getMessages` returns them in `experimental_attachments`.
- [ ] Built-in `read` tool: path of form `attachment://<msgId>/<index>` returns the attachment payload (base64) + content-type.
- [ ] Slack bot accepts image uploads in a thread; the next agent turn sees the image in its context.
- [ ] Web chat accepts file uploads via the upstream `useChat` hook; agent loop receives them.
- [ ] Provider matrix smoke test: same screenshot + "describe this image" prompt returns coherent text from each of the four model providers (#38–#40).
- [ ] PDF: same path works for a small PDF; per-provider quirks documented in `docs/integrations/<provider>.md`.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`
- `32-chat-sdk-slack-bot.md`
- `33-web-chat-fork.md`

## User stories addressed

- 3 (attach a screenshot from a bug report)
- 45 (real work — read tool extends to attachments)
