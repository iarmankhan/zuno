# Observability: Langfuse traces on every LLM and tool call

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Replace the noop wrappers in `packages/observability/src/index.ts` with real Langfuse instrumentation. `withLLMTrace` and `withToolTrace` create a Langfuse span, attach attributes (model id, prompt token count, tool name, exit code), and end on completion (success or failure).

Wire the wrappers into `runTurn`: every model call goes inside `withLLMTrace`, every tool dispatch inside `withToolTrace`. `recordCost` persists per-turn cost; `emitSandboxTick` records `bash` duration → cost.

See TECH_SPEC §"Cost / observability", §3a.2.

## Acceptance criteria

- [ ] `withLLMTrace(name, fn, config)` creates a Langfuse generation span; sets attributes for model id, input tokens, output tokens, latency; ends with `level: error` on thrown.
- [ ] `withToolTrace(name, fn, config)` creates a tool span; sets `tool.name`, `tool.exit_code`, `tool.truncated`.
- [ ] `recordCost` accumulates per-session; surfaces via `agent.run.cost_update` events at the agent loop boundary.
- [ ] `emitSandboxTick(durationMs, scope, config)` writes a custom event Langfuse converts via configured unit price.
- [ ] Integration test: run a turn against a Langfuse-mock HTTP endpoint; assert spans were created with correct attributes.
- [ ] No Langfuse client is imported by `@zuno/agent-loop` directly — the agent loop receives the wrapper functions through deps or is wrapped at the app level. (Re-confirm cleanest wiring during implementation.)

## Blocked by

- `04-model-provider-ai-sdk.md`
- `12-agent-loop-one-turn.md`

## User stories addressed

- 19 (admin sees activity)
- 43 (spend visibility)
