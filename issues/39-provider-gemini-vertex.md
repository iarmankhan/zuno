# Model provider: Gemini on Vertex

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A sibling factory to `createAnthropicModel` in `packages/agent-loop/src/model.ts`, returning a `LanguageModelV1` from `@ai-sdk/google-vertex` configured with `gemini.*` model IDs.

Per TECH_SPEC §M2 "Gemini-on-Vertex — alternative for testing and for cost-sensitive customers; meaningful price/perf delta vs Claude."

API:

```ts
export interface GeminiVertexConfig {
  readonly modelId: string;        // e.g. 'gemini-2.0-pro-exp-02-05'
  readonly project: string;
  readonly location: string;
  readonly serviceAccountKey?: string;
}
export function createGeminiVertexModel(config: GeminiVertexConfig): LanguageModelV1;
```

env.ts adds `MODEL_PROVIDER=gemini-vertex` as a valid value; compose.ts selects this factory accordingly. Tool-calling shape is provider-agnostic at the AI SDK boundary so the agent loop is unchanged.

Verify Gemini's multimodal support (image/PDF) for #35 — Gemini supports both.

See TECH_SPEC §M2 ("Model provider matrix"), §3a.2 (observability).

## Acceptance criteria

- [ ] `createGeminiVertexModel({ modelId, project, location })` returns a working `LanguageModelV1`.
- [ ] env.ts + compose.ts wiring; `MODEL_PROVIDER=gemini-vertex` selects this factory.
- [ ] Smoke test (gated by `RUN_REAL_PROVIDER=1`): M1 fix-failing-test scenario passes; captured in `docs/integrations/gemini-vertex.md`.
- [ ] Multimodal smoke: same image-description prompt as #35's matrix test runs successfully.
- [ ] Tool-calling: a simple `bash` tool call round-trip works (Gemini's tool-call shape can differ from Anthropic's; AI SDK normalizes — verify).
- [ ] BAA: Vertex's BAA covers Gemini; referenced in `docs/COMPLIANCE.md`.

## Blocked by

None — can start immediately (parallel with #38, #40).

## User stories addressed

- 41 (BAA-covered third parties)
- 42 (deployment choice — GCP-routed, cost-sensitive)
