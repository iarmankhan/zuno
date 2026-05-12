# `@zuno/agent-loop`

The agent loop runtime — model dispatch, tool calling, retries, compaction, sub-agent delegation, budget enforcement.

**Use this package directly when:** You want full control over `AgentLoopDeps` (custom storage, custom sandbox composition, custom memory provider). For the typical embedded case use [`@zuno/sdk`](../sdk/README.md)'s `createZuno()` instead.

For the typical embedded case, consume Zuno through the high-level [`@zuno/sdk`](../sdk/README.md) facade — `createZuno(config)` wires this package in alongside everything else with sensible defaults.

## Install

```bash
pnpm add @zuno/agent-loop
```

See `./src` for the public API. Types are emitted at publish time to `./dist/index.d.ts`.
