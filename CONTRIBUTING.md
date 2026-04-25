# Contributing to Zuno

Zuno's previous incarnation failed because functionality accreted directly into the harness until it became unmaintainable. This document codifies the rule that prevents recurrence.

## The decision rule (read before writing any code)

Before adding code to a harness package (`@zuno/agent-loop`, `@zuno/shared`), justify in your PR description **why this cannot be a skill (markdown) or a plugin (typed interface implementation)**.

| If your change is... | It belongs in... |
|---|---|
| A new capability the agent should be able to invoke (call an API, run a tool, follow a procedure) | A **skill** under `skills/` — markdown only |
| A new way to talk to a backend (different storage, different sandbox, different memory store) | A **plugin implementation** — implement the existing interface, ship as a separate package |
| Behaviour that affects every agent run regardless of skill or plugin (loop control flow, compaction, budget enforcement) | The **harness** (`@zuno/agent-loop`) — and you'd better have a good reason |

If your PR adds harness code without that justification, expect review pushback.

## Mechanical guardrails (CI enforces)

- **LOC budget.** `packages/agent-loop/src/loop.ts` ≤ 500 LOC. `packages/agent-loop/` total ≤ 2000 LOC. Overshoot fails CI.
- **No `any`. No `as` casts.** ESLint blocks both. Use type guards and Zod parsing.
- **No cross-plugin imports.** `eslint-plugin-boundaries` + `@zuno/boundary-rules/no-cross-plugin-impl-import` block them.
- **Only `@zuno/memory` may register tools** into the agent loop. The custom rule `@zuno/boundary-rules/only-memory-plugin-registers-tools` enforces.
- **Zod at every boundary.** HTTP, DB row → domain, LLM output, webhook payloads, skill frontmatter.

## Before you push

```sh
pnpm install
pnpm turbo run typecheck lint test
pnpm tsx tools/loc-budget.ts
```

CI runs the same gates.

## License

By contributing, you agree your contributions are MIT-licensed.
