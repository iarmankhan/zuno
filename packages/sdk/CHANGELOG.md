# @zuno-ai/sdk

## 0.2.2

### Patch Changes

- **Self-contained tool authoring.** `@zuno-ai/sdk` now re-exports the full tool-authoring surface so consumers never have to reach into `@zuno-ai/shared` or install `neverthrow` as a separate dep:
  - Types: `Tool`, `ToolContext`, `ToolError`, and all brand types (`SessionId`, `OrgId`, `UserId`, `MessageId`, `TaskId`, `WorkspaceId`, `WorkingCopyId`, `ScheduleId`, `MemoryEntryId`, `MemoryDraftId`, `ServiceAccountId`, `EventSequence`).
  - Brand constructors: `newId`, `orgId`, `userId`, `sessionId`, `taskId`, `workspaceId`, `workingCopyId`, `messageId`, `memoryEntryId`, `memoryDraftId`, `serviceAccountId`, `scheduleId`, `eventSequence`.
  - `neverthrow` helpers: `ok`, `err`, and the `Result` type.

  A custom tool now looks like:

  ```ts
  import { type Tool, ok, err } from "@zuno-ai/sdk";
  import { z } from "zod";

  const myTool: Tool<typeof Input, typeof Output> = {
    name: "my_tool",
    description: "...",
    inputSchema: Input,
    outputSchema: Output,
    async execute(input, ctx) {
      return ok({
        /* ... */
      });
    },
  };
  ```

  No more `import { Tool } from '@zuno-ai/shared'` / `import { ok, err } from 'neverthrow'` — the SDK is the single entry point as advertised.

- Updated dependencies
  - @zuno-ai/agent-loop@0.2.2
  - @zuno-ai/ai-sdk-stream@0.2.2
  - @zuno-ai/memory@0.2.2
  - @zuno-ai/sandbox@0.2.2
  - @zuno-ai/sandbox-daytona@0.2.2
  - @zuno-ai/sandbox-direct-system@0.2.2
  - @zuno-ai/sandbox-local-docker@0.2.2
  - @zuno-ai/shared@0.2.2
  - @zuno-ai/skills@0.2.2
  - @zuno-ai/storage@0.2.2

## 0.2.1

### Patch Changes

- **Silence AI SDK v6 system-message security warning.** `callModel` and `generateOnce` in `@zuno-ai/agent-loop` now partition system-role messages out of the `messages` array and pass them via `streamText` / `generateText`'s top-level `system:` field. AI SDK v6 logs a `"System messages in the prompt or messages fields can be a security risk"` warning on every model call that mixes system messages into `messages`; a future major will turn this into an error.

  The harness was assembling 1-N system messages (base prompt + always-loaded skill block + memory snapshot + occasional grace-turn / empty-retry hints), all of which already sat before any user/assistant turn, so concatenating them with a blank line preserves semantic order. No behavior change — just no more warning spam on `zuno.chat()`.

- Updated dependencies
  - @zuno-ai/agent-loop@0.2.1
  - @zuno-ai/ai-sdk-stream@0.2.1
  - @zuno-ai/memory@0.2.1
  - @zuno-ai/sandbox@0.2.1
  - @zuno-ai/sandbox-daytona@0.2.1
  - @zuno-ai/sandbox-direct-system@0.2.1
  - @zuno-ai/sandbox-local-docker@0.2.1
  - @zuno-ai/shared@0.2.1
  - @zuno-ai/skills@0.2.1
  - @zuno-ai/storage@0.2.1

## 0.2.0

### Minor Changes

- **Zero-config hello-world.** `createZuno({ model })` now boots without a `database` config, using an in-memory storage backend. New `zuno.chat(prompt)`, `zuno.stream(prompt)`, and `zuno.reset()` methods replace the explicit `createSession` → `appendMessage` → `runTurn` ceremony for the simple single-thread case. The full multi-tenant API stays intact for production apps.
  - **`@zuno-ai/storage`** — new `createMemoryStorage()` export. Implements the full `Storage` interface backed by in-process `Map`s; passes 74 of 77 conformance tests (the 3 skipped are Postgres-specific: transaction rollback semantics and FK constraint enforcement). Suitable for dev, tests, and embedded scripts; swap to `createPostgresStorage` for persistence.
  - **`@zuno-ai/sdk`** — `ZunoConfig.database` is now optional. When omitted, the SDK uses the in-memory backend, mints an anonymous default session, and exposes:
    - `zuno.chat(prompt)` — appends a user message, runs a turn, returns the assistant's text. Session is cached on the client so follow-up calls continue the thread.
    - `zuno.stream(prompt)` — same shape, returns a `ReadableStream<UIMessageChunk>` (AI SDK v6).
    - `zuno.reset()` — clears the cached session.
    - `zuno.defaults` — the anonymous `orgId` / `userId` the façade uses.
  - **README** — rewritten to lead with the 5-line memory-mode hello-world. Postgres becomes the "Adding a database (production)" section.

  Hello-world is now: `pnpm add @zuno-ai/sdk ai @ai-sdk/anthropic` + 5 lines of TypeScript. No Postgres, no Docker, no session ceremony.

### Patch Changes

- Updated dependencies
  - @zuno-ai/agent-loop@0.2.0
  - @zuno-ai/ai-sdk-stream@0.2.0
  - @zuno-ai/memory@0.2.0
  - @zuno-ai/sandbox@0.2.0
  - @zuno-ai/sandbox-daytona@0.2.0
  - @zuno-ai/sandbox-direct-system@0.2.0
  - @zuno-ai/sandbox-local-docker@0.2.0
  - @zuno-ai/shared@0.2.0
  - @zuno-ai/skills@0.2.0
  - @zuno-ai/storage@0.2.0
