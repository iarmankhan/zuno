# `@zuno-ai/memory`

Memory provider — storage-backed user/org memory entries with frozen-snapshot semantics and the `memory` tool surface.

**Use this package directly when:** You want to swap in a custom memory provider, or you're building a composition root that needs `createBuiltinMemory(storage)` directly. The SDK's `createZuno()` wires this up by default.

For the typical embedded case, consume Zuno through the high-level [`@zuno-ai/sdk`](../sdk/README.md) facade — `createZuno(config)` wires this package in alongside everything else with sensible defaults.

## Install

```bash
pnpm add @zuno-ai/memory
```

See `./src` for the public API. Types are emitted at publish time to `./dist/index.d.ts`.
