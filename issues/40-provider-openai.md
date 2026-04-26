# Model provider: OpenAI

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A sibling factory to `createAnthropicModel`, returning a `LanguageModelV1` from `@ai-sdk/openai`.

Per TECH_SPEC §M2 "OpenAI — for customers standardized on OpenAI; also useful as a sanity-check second-opinion in dev."

API:

```ts
export interface OpenAIConfig {
  readonly modelId: string;        // e.g. 'gpt-4o', 'gpt-4o-mini'
  readonly apiKey: string;
  readonly baseUrl?: string;       // for Azure OpenAI / proxies
  readonly organization?: string;
}
export function createOpenAIModel(config: OpenAIConfig): LanguageModelV1;
```

env.ts adds `MODEL_PROVIDER=openai`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` (optional, for Azure), `OPENAI_ORG_ID` (optional). compose.ts selects this factory.

Validate multimodal (#35), tool-calling, and the retry/classifier semantics on rate-limit errors specifically (OpenAI's 429 shape differs slightly from Anthropic's).

See TECH_SPEC §M2 ("Model provider matrix"), §3a.2 (observability).

## Acceptance criteria

- [ ] `createOpenAIModel({ modelId, apiKey })` returns a working `LanguageModelV1`.
- [ ] env.ts + compose.ts wiring; `MODEL_PROVIDER=openai` selects this factory.
- [ ] Smoke test (gated by `RUN_REAL_PROVIDER=1`): M1 fix-failing-test scenario passes; captured in `docs/integrations/openai.md`.
- [ ] Multimodal smoke: image-description prompt works.
- [ ] Tool-calling round-trip works (OpenAI's `function_call` shape vs Anthropic's `tool_use` — AI SDK normalizes).
- [ ] Rate-limit classifier still maps OpenAI 429s to `rate_limited` per the M1 #classifyStreamError logic; add a test case if the message shape differs.
- [ ] BAA: OpenAI's BAA available for enterprise tier; referenced in `docs/COMPLIANCE.md`. NOTE in compliance: the standard tier does NOT have BAA; PHI customers MUST be on enterprise.

## Blocked by

None — can start immediately (parallel with #38, #39).

## User stories addressed

- 41 (BAA-covered third parties — enterprise tier)
- 42 (deployment choice — OpenAI-standardized customers)
