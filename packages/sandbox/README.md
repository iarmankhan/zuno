# `@zuno-ai/sandbox`

The `Sandbox` interface — Zuno's contract for sandboxed tool execution. Implementations live in sibling packages.

**Use this package directly when:** You're building a custom sandbox vendor. The three built-in implementations are [`@zuno-ai/sandbox-direct-system`](../sandbox-direct-system), [`@zuno-ai/sandbox-local-docker`](../sandbox-local-docker), and [`@zuno-ai/sandbox-daytona`](../sandbox-daytona).

For the typical embedded case, consume Zuno through the high-level [`@zuno-ai/sdk`](../sdk/README.md) facade — `createZuno(config)` wires this package in alongside everything else with sensible defaults.

## Install

```bash
pnpm add @zuno-ai/sandbox
```

See `./src` for the public API. Types are emitted at publish time to `./dist/index.d.ts`.
