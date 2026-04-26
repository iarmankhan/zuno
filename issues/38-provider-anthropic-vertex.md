# Model provider: Anthropic on Vertex

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A sibling factory to `createAnthropicModel` in `packages/agent-loop/src/model.ts`. Returns a `LanguageModelV1` from `@ai-sdk/google-vertex` configured with `anthropic.*` model IDs (Claude served via Google Vertex AI).

Per TECH_SPEC §M2 "Anthropic-on-Vertex (Claude via Vertex) — for customers with GCP commits, GCP-only data residency, or GCP-routed BAA preference."

API:

```ts
export interface AnthropicVertexConfig {
  readonly modelId: string;        // e.g. 'claude-sonnet-4-5@20250929'
  readonly project: string;        // GCP project id
  readonly location: string;       // GCP region
  readonly serviceAccountKey?: string;  // JSON or path to JSON; falls back to ADC
}
export function createAnthropicVertexModel(config: AnthropicVertexConfig): LanguageModelV1;
```

`apps/api-gateway/src/env.ts` adds the env vars: `MODEL_PROVIDER=anthropic-vertex`, `GCP_PROJECT`, `GCP_LOCATION`, `GCP_SERVICE_ACCOUNT_KEY` (optional). `apps/api-gateway/src/compose.ts` selects the factory based on `MODEL_PROVIDER`.

See TECH_SPEC §M2 ("Model provider matrix" bullet), §3a.2 (observability — provider id flows into Langfuse traces).

## Acceptance criteria

- [ ] `createAnthropicVertexModel({ modelId, project, location })` returns a working `LanguageModelV1`.
- [ ] env.ts + compose.ts wiring: `MODEL_PROVIDER=anthropic-vertex` selects this factory; missing GCP_* env vars produce a clear validation error.
- [ ] Smoke test (gated by `RUN_REAL_PROVIDER=1`): runs the M1 fix-failing-test scenario against a real Anthropic-on-Vertex deployment; result captured in `docs/integrations/anthropic-vertex.md`.
- [ ] BAA confirmation referenced in `docs/COMPLIANCE.md` (Vertex's BAA covers Anthropic models served through it).
- [ ] Model retry/classifier behavior matches the direct-Anthropic factory (rate-limit → retry; auth → no retry).

## Blocked by

None — can start immediately (parallel with #39, #40).

## User stories addressed

- 41 (BAA-covered third parties)
- 42 (deployment choice — GCP-routed)
