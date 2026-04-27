# evalite + skill / sub-agent unit evals

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — why this exists

Layer 1 (#48 Langfuse experiments) catches whole-task regressions. Layer 2 catches per-skill / per-prompt-fragment regressions in a fast TS-native CI loop — minutes per PR, not the slower full-corpus run. evalite (`.eval.ts` files, Vitest API, AI SDK adapter) is the right fit: TS-native, OSS, Vitest-shaped DX, no service to operate, runs in the same workspace as the rest of the test suite.

## What to build

### A. evalite wiring

- Add `evalite` and its AI SDK adapter as devDeps at the workspace root.
- New Turbo task `eval` (separate from `test`) that runs `*.eval.ts` files. Cached the same way `test` is.
- Per-package `vitest.config.ts` already in place; add an `eval` config in each package that has skills / prompts to evaluate.
- CI workflow extension: `pnpm eval` runs on every PR alongside `pnpm test`.

### B. Initial unit-eval coverage

For each M2 bundled skill, write a `.eval.ts` with at least 3 input → expected-output pairs. Use evalite's AI SDK integration via `wrapAISDKModel` so model calls are traced and cached.

- `skills/git/git.eval.ts` — given a "make a commit" prompt, the agent's first tool call is `bash` with a sensible `git` command. (LLM-judge OR pattern match on the tool-call args.)
- `skills/npm/npm.eval.ts` — given "install foo", the first tool call is `bash npm install foo` or equivalent.
- `skills/dispatch-plan/dispatch-plan.eval.ts` — given a 3-task plan in a markdown file, the agent's behavior includes 3 `delegate_task` calls (one per checkbox).
- `skills/journal-this/journal-this.eval.ts` — given a "summarize what you did" prompt, agent uses the journal-this skill's structure.
- `skills/org-rules/org-rules.eval.ts` — when the org has a "use TypeScript strict mode" rule loaded, the agent's code edits respect it.
- `skills/memory/memory.eval.ts` — given "remember I prefer terse output", agent calls the memory tool with `target=user`.

Each eval also runs a **harness-level smoke**:

- `packages/agent-loop/src/loop.eval.ts` — synthetic traces verifying the loop's turn-by-turn shape doesn't change unexpectedly. Specifically: a 3-turn task produces exactly 3 `agent.turn.started` events; `delegate_task` produces a `waiting_on_children` outcome.

### C. Cost / determinism

- evalite's `wrapAISDKModel` caches model calls deterministically by input hash. First run is cold; subsequent CI runs replay from cache. Cost should be bounded to ≤$1/PR after the first cache warm-up.
- A `EVALITE_REGENERATE=1` env var forces re-recording (used when prompts genuinely change).
- Cache directory committed under `.evalite-cache/` (gitignored binary blobs; SHAs in a manifest committed).

### D. Static HTML reports

evalite produces a static HTML report per run. CI uploads the HTML as a workflow artifact so reviewers can inspect failures without rerunning locally.

## Acceptance criteria

- [ ] `evalite` and `evalite/ai-sdk` (or current name) added as workspace devDeps.
- [ ] `pnpm eval` defined at root; runs across packages via Turbo. Cached correctly (touching unrelated package doesn't re-run unrelated evals).
- [ ] At least 6 skill `.eval.ts` files exist (one per M2 bundled skill) with ≥3 cases each.
- [ ] `loop.eval.ts` covers turn-shape + `delegate_task → waiting_on_children` smoke.
- [ ] CI runs `pnpm eval` on every PR. HTML report uploaded as artifact.
- [ ] Cache layer keeps PR cost ≤$1 after warm-up. Manual override via `EVALITE_REGENERATE=1`.
- [ ] `docs/evals.md` extended: how to add a `.eval.ts`, when to use evalite vs. Layer 1 corpus, when to regenerate cache.

## Blocked by

- `48-eval-corpus-and-langfuse-experiments.md` (so the eval-discipline conventions are set first)
- `30-memory-layer-2a-org.md` (org-rules skill eval needs real memory layer)

## Notes

- evalite is in beta as of April 2026. If an instability surfaces (hangs, cache corruption, etc.), the fallback is a hand-rolled Vitest harness with our own `wrapAISDKModel` that does the same caching. Document the fallback path in `docs/evals.md`.
- These evals catch **regression in agent behavior on small inputs**. They do NOT replace Layer 1 (whole-task regression) or Layer 3 (public benchmark). Three layers, three purposes.

## User stories addressed

- 36 (contributor: CI fails on regression)
- 39 (contributor: tight feedback loop on whether their PR helped or hurt)
