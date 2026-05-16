# Contributing to Zuno

Thanks for the interest. This document is short on purpose — Zuno's design discipline is also its contribution rule.

## The one rule

Zuno's previous incarnation failed because functionality accreted directly into the harness until it became unmaintainable. The rule that prevents recurrence:

> **Before adding code to a harness package (`@zuno-ai/agent-loop`, `@zuno-ai/shared`), justify in the commit message why this cannot be a skill (markdown) or a plugin (typed interface implementation).**

| If your change is… | It belongs in… |
|---|---|
| A new capability the agent should be able to invoke (call an API, run a tool, follow a procedure) | A **skill** under [`skills/`](./skills/) — markdown only |
| A new way to talk to a backend (different storage, different sandbox, different memory store) | A **plugin implementation** — implement the existing interface, ship as a separate package |
| Behaviour that affects every agent run regardless of skill or plugin (loop control flow, compaction, budget enforcement) | The **harness** (`@zuno-ai/agent-loop`) — and you'd better have a good reason |

If a commit adds harness code without that justification, expect to revisit it.

## Mechanical guardrails (CI enforces)

- **LOC budget.** `packages/agent-loop/src/loop.ts` ≤ 500 LOC. `packages/agent-loop/` total ≤ 2000 LOC. Overshoot fails CI.
- **No `any`. No `as` casts.** ESLint blocks both. Use type guards and Zod parsing.
- **No cross-plugin imports.** `eslint-plugin-boundaries` plus `@zuno-ai/boundary-rules/no-cross-plugin-impl-import` block them.
- **Only `@zuno-ai/memory` may register tools** into the agent loop. The custom rule `@zuno-ai/boundary-rules/only-memory-plugin-registers-tools` enforces.
- **Zod at every boundary.** HTTP, DB row → domain, LLM output, webhook payloads, skill frontmatter.

## Getting set up

```bash
pnpm install
pnpm db:up                 # local Postgres + Langfuse via docker-compose
cp .env.example .env       # add ANTHROPIC_API_KEY (or other provider creds)
pnpm typecheck
pnpm test
```

Node ≥ 22 and pnpm 9.x. Docker is required only for `local-docker` sandbox tests and `eval:fast`.

## Local gates — run before pushing

The full set of automated quality checks is one command:

```sh
pnpm ci
```

Which expands to:

```sh
pnpm typecheck
pnpm lint
pnpm loc-budget
pnpm test
pnpm eval:fast    # end-to-end agent evals over evals/tasks/*
```

Everything except `eval:fast` runs offline. `eval:fast` needs local Postgres (`pnpm db:up`) + Docker running + `ANTHROPIC_API_KEY` (or your configured `MODEL_PROVIDER` creds) in `.env`. It boots the harness end-to-end against `evals/tasks/*`, runs deterministic scorers, and exits non-zero if any task regresses vs `evals/baseline.json`. Hard caps: $1, 5 minutes wall.

## Eval gate

`pnpm eval:fast` is the merge bar. Anything pushed to `main` should have it green first. The runner walks `evals/tasks/*`, drives each through `POST /agent/runs`, scores with the per-task `score.sh`, and diffs vs the on-disk baseline.

When you change the agent loop, the system prompt, or the tool registry — `packages/agent-loop/src/{loop,loop-context,built-in-tools,loop-dispatch}.ts` — also run the **full** tier (`pnpm eval:run` with no flags) so the LLM-as-judge layer scores qualitative regressions. Caps: $10, 25 min.

Single-task debugging:

```sh
pnpm eval:run --task <id>             # rerun one task fast
pnpm eval:run --record                # overwrite baseline after an intentional drift
pnpm eval:run --against <git-ref>     # diff vs the baseline at a specific ref
pnpm eval:real                        # public-network / real-task suite
```

`pnpm eval:real` is slower and more variable than the fixture suite, so it is not part of `pnpm ci`. It is still the load-bearing run before calling the harness "production-stable" because it exercises real networked tasks rather than only fixture repos.

When an eval run fails, do not jump straight into blind patching. Run:

```sh
pnpm eval:diagnose
```

Fix the smallest classified root cause first, rerun the failing task, and only then rerun the full suite. The goal is a repeatable diagnose-fix-rerun loop, not one-off hero debugging.

### Accepting an intentional regression

If you are intentionally accepting a regression — model swap, prompt rewrite, dropped feature — set the env var `ZUNO_EVAL_ACCEPT_REGRESSION` to a one-line reason for the run that records the new baseline:

```sh
ZUNO_EVAL_ACCEPT_REGRESSION="swapping default model from sonnet-4.5 to sonnet-4.6; \
dogfooding judge score expected to dip 2-3 points pending tuning" \
pnpm eval:run --record
```

The runner appends the reason to `evals/baseline.json` so the next contributor sees *why* the bar shifted. No silent regressions; every drop on a deterministic check or >5 points on a judge score requires the env-var reason.

### Optional: pre-push hook

If you want the gate to run automatically every `git push`, install the sample hook:

```sh
ln -s ../../.githooks/pre-push .git/hooks/pre-push
```

The hook runs `pnpm ci`, blocks the push on failure, and skips if you pass `--no-verify`.

## Pull requests

- Branch off `main`, keep PRs small, and target one change per PR. If your PR is hard to review in one sitting, split it.
- Commit messages: imperative mood. If your change touches a harness package, include the "why this can't be a skill/plugin" justification in the body.
- Run `pnpm ci` locally before opening. Don't push red.
- Use [Changesets](https://github.com/changesets/changesets) for any change that bumps a published package version: `pnpm changeset`.

## Reporting issues

- **Bugs / regressions:** open a GitHub issue with the minimal repro, the eval task ID (if applicable), and the agent-loop log line that surprised you.
- **Security:** please email security disclosures privately rather than filing a public issue. Contact details in [`SECURITY.md`](./SECURITY.md) once published; until then, open a confidential GitHub Security Advisory.

## License

By contributing, you agree your contributions are MIT-licensed.
