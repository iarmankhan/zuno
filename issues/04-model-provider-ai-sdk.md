# Model provider: AI SDK Anthropic integration + retry/classifier

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Build a small, untyped-no-more wrapper inside `@zuno/agent-loop` (NOT a separate `ModelProvider` package — that's been retired) that owns calls into Vercel AI SDK with `@ai-sdk/anthropic`. Returns `streamText` results unmodified for the caller. Wraps each call with `retryWithBackoff` (already implemented) using `classifyModelError` (already implemented). Treats `rate_limit` and `overloaded` as retryable; surfaces `auth`, `context_overflow`, `unknown` as terminal.

Reads model id and api key from `AgentLoopDeps.model`; the agent loop calls a single `callModel(messages, tools, signal)` helper.

See TECH_SPEC §3 intro (model provider stance), §9 M1 scope (`@ai-sdk/anthropic` for M1).

## Acceptance criteria

- [ ] `packages/agent-loop/src/model.ts` exports `callModel(messages, tools, opts): AsyncIterable<StreamChunk>` plus a non-streaming `generateOnce` for compaction.
- [ ] Calls go through `retryWithBackoff` with default options.
- [ ] Cassette-style tests at the HTTP boundary (not at the AI SDK boundary) cover: success, rate-limit retry-then-success, rate-limit-then-fail, auth-fail, context-overflow.
- [ ] `AbortSignal` cancels an in-flight stream cleanly; no orphan promises.
- [ ] No model version string is hardcoded outside the deps' `model.id`.

## Blocked by

None — can start immediately.

## User stories addressed

- 45 (agent does real work)
