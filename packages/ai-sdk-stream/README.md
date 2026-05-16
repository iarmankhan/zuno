# `@zuno-ai/ai-sdk-stream`

Pure translator from Zuno `AgentEvent`s to AI SDK v6 UIMessage Stream Protocol chunks. Zero gateway dependency.

**Use this package directly when:** You're building your own stream orchestration on top of Zuno's typed event log (e.g. a domain-specific overlay layer that classifies events and injects custom `data-*` parts before forwarding to `useChat`).

For the typical embedded case, consume Zuno through the high-level [`@zuno-ai/sdk`](../sdk/README.md) facade — `createZuno(config)` wires this package in alongside everything else with sensible defaults.

## Install

```bash
pnpm add @zuno-ai/ai-sdk-stream
```

See `./src` for the public API. Types are emitted at publish time to `./dist/index.d.ts`.
