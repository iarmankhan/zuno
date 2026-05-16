/**
 * AI SDK v6 UIMessage Stream Protocol translator. Pipes Zuno
 * `AgentEvent` rows into v6 `UIMessageChunk`s so embedded callers can
 * feed the result straight into `useChat` / `useUIMessage` /
 * `readUIMessageStream`.
 *
 * Most consumers won't need to import from here directly — the
 * top-level `streamChatTurn(...)` on `ZunoClient` returns a
 * `ReadableStream<UIMessageChunk>` already wired up. Reach for this
 * subpath when you're building your own stream orchestration (e.g. a
 * Kepler-style overlay layer that classifies and injects domain parts).
 */
export * from '@zuno-ai/ai-sdk-stream';
