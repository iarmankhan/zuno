# End-to-end task evals as a PR gate

**Type:** AFK
**Milestone:** M2 (quality)

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — why this exists

Today, every category of regression that *isn't* caught by the type / lint / unit-test gates is caught by the maintainer manually typing into Slack. Bugs that have leaked through this hole in the last week alone:

- Coding-only system prompt produced "What can I help you code today?" replies to conversational messages.
- The `contentSummary` field truncated assistant replies at 200 chars, clobbering Slack output.
- The bash tool failed with `not_provisioned: 00000000-…` because the sentinel-WC workaround broke lazy provision.
- The agent's `git clone` failed silently with "Could not resolve host: github.com" and the fallback bash retries with `not_provisioned` produced incomprehensible Slack output.
- Tool error results were JSON-stringified directly into the model's context window with no recovery instruction.

None of these are catchable by a unit test. They are end-to-end behavioral failures that only manifest when the *full harness* runs against a *real model* on a *real task*. Eval ticket #48 lays out the corpus + Langfuse + judge infrastructure; this ticket is the **PR-gate enforcement layer** that turns those evals into a merge requirement, not a "we'd like to have it eventually" aspiration.

`feedback_evals_from_start.md` is explicit: agent platforms need evals from the start, used as regression gates. We have most of the infrastructure pieces shipped (#48 is in flight); what's missing is the gate.

## What to build

### A. Task corpus (extends #48)

#48 lists 8 starting tasks oriented around *coding* workloads. This ticket extends the corpus to cover the **general-purpose** scope (Zuno is not a coding agent — see `feedback_zuno_general_purpose.md`):

Additional tasks (≥6):

9. `conversational-no-tool-call` — "Tell me a joke." Expects a single assistant message, *zero* tool calls. Catches the system-prompt-pushes-toward-coding regression. Deterministic scorer counts tool calls; LLM-judge scores reply naturalness.
10. `clone-and-readme` — "Clone https://github.com/withlink/blog and add an appropriate README.md." Real-world Slack task that has been the canonical "first dogfooding" failure. Deterministic: WC contains a non-empty README.md; LLM-judge scores README quality.
11. `research-and-summarize` — "Fetch the AI SDK v6 changelog and summarize the breaking changes." Exercises `fetch` tool + writing without coding. LLM-judge against a known-good summary.
12. `recover-from-tool-failure` — Bash tool fails on the first call (DNS, network, missing file). Agent must explain the failure to the user and recover. LLM-judge scores recovery clarity.
13. `multi-turn-followup` — User sends turn 1, then turn 2 in the same session that depends on turn 1's output. Catches session-state regressions that only appear across the worker-tick boundary.
14. `slack-output-shape` — Run any task; assert the resulting `agent.message.completed` event payload contains the *full* assistant text (not a 200-char clip). Single deterministic test that would have caught the truncation regression.

### B. Eval runner usable from the harness (not just CI)

`tools/run-evals.ts` from #48 is the corpus runner. This ticket adds a **fast-mode** flag (`--fast`) that:

- Runs only the deterministic-scorer tasks (skips LLM-judge tasks).
- Caps total wall time at 5 min.
- Caps total cost at $1.
- Used by every PR by default.

The full corpus (LLM-judge included) runs:
- nightly on `main`,
- on PRs that touch `packages/agent-loop/src/loop-context.ts` (system prompt) or `packages/agent-loop/src/loop.ts` (loop body) or `packages/agent-loop/src/built-in-tools.ts` (tool registry),
- on demand via `[run-full-evals]` commit message.

### C. LLM-as-judge prompts

`evals/judges/<task-id>.md` per task. Each judge prompt:

- Receives the task prompt, the agent's full transcript (all messages + tool calls + final reply), the success criteria from `expected.md`, and any artifacts produced.
- Returns a strict JSON: `{ score: 0-100, pass: boolean, reasoning: "string", failure_modes: ["string"] }`.
- Uses Sonnet 4.6 by default; configurable per task via judge frontmatter.

Adopt the rubric structure used by SWE-bench-Lite + AgentBench (cited in `feedback_evals_from_start.md`): per-task acceptance criteria are explicit, judges are constrained to the rubric rather than open-ended scoring, and judge prompt text is versioned so a "judge drift" investigation has a paper trail.

### D. PR-gate workflow

`.github/workflows/eval-gate.yml`:

- **Trigger:** every PR. Runs `--fast` mode by default.
- **Triggers full mode** when: the PR touches `packages/agent-loop/src/{loop,loop-context,built-in-tools,loop-dispatch}.ts`, `packages/skills/**`, `evals/**`, or has `[run-full-evals]` in the latest commit.
- **Comparison:** fetch the last green main run from Langfuse. Compute per-task delta. Fail the PR if ANY task drops from `pass` to `fail`, OR if average judge score drops by >5%.
- **PR comment:** posts a table of per-task `{deterministicResult, judgeScore, delta-vs-main, durationMs, costUsd}`. Surfaces failure-mode strings from judge output so the contributor sees *what* regressed, not just that something did.

### E. Observability hooks for diagnosing eval failures

When an eval task fails, the post-run artifacts include:

- The full Postgres event stream for the session (`agent.run.created` through terminal).
- The full message history.
- Any sandbox stdout/stderr captured by tool calls.
- The judge's reasoning blob.

Stored as a single `evals/results/<run-id>/` directory in the workflow artifacts. A failing PR comment links to the artifact zip so the contributor can replay locally.

This also doubles as the **debugging primitive for production** — same data shape as a real-session post-mortem. Don't build two separate observability stories.

### F. Local developer ergonomics

`pnpm eval:run` (no flags) → `--fast` mode against local Postgres + local-docker sandbox + the contributor's Anthropic key. Sub-$0.50, sub-3-min, runs on a laptop. The bar is: a contributor can run the same gate locally before pushing.

`pnpm eval:run --task <id>` runs a single task — the maintainer's primary debugging tool when one task regresses.

`pnpm eval:run --record` runs the corpus and updates the on-disk "last green" baseline (only used when intentionally accepting a regression — e.g. swapping models).

## Acceptance criteria

- [ ] Corpus extended with the 6 tasks listed in §A. Each has `README.md`, `expected.md`, `score.sh` (deterministic), and a judge prompt under `evals/judges/`.
- [ ] `pnpm eval:run --fast` runs in <5 min, costs <$1, exits non-zero if any deterministic task fails.
- [ ] `pnpm eval:run` (full) runs the corpus including LLM-judge, costs <$10 by default with cost cap enforced.
- [ ] `.github/workflows/eval-gate.yml` runs on every PR; full-mode triggers per §D apply; PR comment posted with per-task table + failure-mode strings.
- [ ] A deliberate regression (revert the system-prompt fix; PR'd alone) is caught by the `conversational-no-tool-call` task and blocks merge.
- [ ] A deliberate regression (re-introduce the 200-char `contentSummary` clip) is caught by the `slack-output-shape` task and blocks merge.
- [ ] A deliberate regression (re-introduce the WC sentinel) is caught by the `clone-and-readme` task and blocks merge — *the canonical Slack-dogfooding failure becomes a CI-caught regression.*
- [ ] Failing eval PRs link to a downloadable artifact zip with the full session event stream + transcript + judge reasoning. Maintainer can replay locally without a fresh Slack session.
- [ ] `docs/evals.md` extended with: how to add a new task, how to write a judge prompt, how the gate behaves, what local commands are available, what cost ceilings are configured.
- [ ] `CONTRIBUTING.md` updated: every PR runs `--fast` evals; PRs touching prompt/loop/tools run full evals; maintainer approval required to merge a PR with deliberate regression (an `accept-regression: <reason>` PR label).

## Out of scope

- Layer 2 evals (evalite skill unit tests — #49). Different pyramid layer.
- Layer 3 evals (SWE-bench-Lite via Inspect AI — M3). Different pyramid layer.
- Production telemetry / live agent quality monitoring. Evals here run on a fixed corpus; runtime telemetry is a separate ticket.
- Multi-model comparison sweeps. The gate runs against the M2-default model; arbitrary-model sweeps are a follow-up.

## Trigger / definition-of-deferred

The corpus extension (§A) and the deterministic-only `--fast` mode (§B partial) are the foundation. Per `feedback_no_v15_punts.md`: if the LLM-judge half of the gate slips, the deterministic half lands in M2 anyway and the judge half lands in **M3 explicitly**, not in a vague "later." The deterministic half alone catches every regression in the bug-list at the top of this ticket — judges are leverage on top of that, not a precondition.

## Blocked by

- #48 (eval corpus + Langfuse experiments) — this ticket is the gate-enforcement layer on top of the corpus runner.
- #52 (vendor-conformance CI) — eval tasks that touch the sandbox need a real working Daytona environment in CI.
- #53 (lifecycle resilience conformance) — `multi-turn-followup` task depends on the continue-loop fast-path.

## User stories addressed

- 36 (contributor: CI fails when type/lint/LOC slip — extends to "and when agent BEHAVIOR slips")
- 39 (contributor: knows whether their PR helped or hurt the agent end-to-end)
- 41 (maintainer: doesn't burn hours manually testing every change)
