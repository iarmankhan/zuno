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

## Eval gate (#54)

Every PR runs `pnpm eval:run --fast` — a deterministic-only end-to-end
agent eval over `evals/tasks/*` against local Postgres + local-docker
sandbox. Hard caps: $1, 5 minutes wall. The job fails the merge if any
task's deterministic check fails or any task regressed vs the
`origin/main` baseline.

PRs that touch the loop, system prompt, or tool registry also run the
**full** mode (LLM-judge tier on top, $10 / 25min caps). Specifically,
the full job triggers when the PR changes any of:

- `packages/agent-loop/src/loop.ts`
- `packages/agent-loop/src/loop-context.ts`
- `packages/agent-loop/src/built-in-tools.ts`
- `packages/agent-loop/src/loop-dispatch.ts`

Or when the PR title or any commit message contains the literal marker
`[run-full-evals]` — opt-in for cases where the path heuristic doesn't
catch the change but you want judge coverage anyway.

### Local equivalent

```sh
pnpm eval:run --fast            # PR gate, deterministic only
pnpm eval:run                   # full (judge tier on top)
pnpm eval:run --task <id>       # single task, primary debugging tool
pnpm eval:run --record          # overwrite baseline after a passing run
pnpm eval:run --against origin/main   # diff vs the baseline at a ref
```

### Accepting an intentional regression

If you are intentionally accepting a regression — model swap, prompt
rewrite, dropped feature — open the PR with the `accept-regression`
label AND a one-line reason in the PR description (e.g. `accept-regression:
swapping default model from sonnet-4-5 to sonnet-4-6; dogfooding judge
score is expected to dip 2-3 points pending tuning`). The reviewer can
then `pnpm eval:run --record` after merge to update the baseline.

No silent regressions — every drop on a deterministic check or >5
points on a judge score requires the label + the reason. See
`docs/evals.md` for the full runbook.

## License

By contributing, you agree your contributions are MIT-licensed.
