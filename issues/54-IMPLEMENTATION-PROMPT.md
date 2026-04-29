# Implementation Prompt — End-to-end Task Evals as PR Gate (#54)

> Hand this prompt verbatim to a fresh AI agent (Claude / Codex / Cursor / etc.) when you're ready to implement #54. The prompt is self-contained: it explains *why*, points at *what*, defines *done*, and codifies how to ship without breaking the existing harness. Read `issues/54-e2e-task-evals-as-pr-gate.md` for the full spec — this prompt assumes you have that ticket open in another tab.

---

## You are picking up #54

You're implementing the **end-to-end task evals as a PR gate** for the Zuno harness at `/Users/arman/Development/somethings/zuno`. The repository is the codebase — read first, then plan, then ship.

**Why this matters:** the maintainer has been the integration test for a week. Every regression gets caught by typing into Slack and watching things fail. That's not production-grade. Your job is to build the safety net so the maintainer doesn't burn hours on manual verification every time the harness changes. **No more "ship and pray";** every PR runs a curated set of real tasks against the real harness, scored by deterministic checkers + LLM-as-judge, and fails the PR if quality drops.

The bar: a PR that re-introduces any of the bugs in the "regression catalog" below MUST fail your gate. If even one of those slips through after you ship, the gate is broken.

---

## Read these first (in order)

1. **`issues/54-e2e-task-evals-as-pr-gate.md`** — the ticket. Authoritative. Includes acceptance criteria, scope cuts, deferred items.
2. **`issues/48-eval-corpus-and-langfuse-experiments.md`** — the parent ticket you're extending. Read end-to-end; do not duplicate work it already covers.
3. **`HANDOFF.md`** — codebase orientation, conventions, engineering bar.
4. **`feedback_evals_from_start.md` and `feedback_zuno_general_purpose.md`** in the maintainer's memory dir (`/Users/arman/.claude/projects/-Users-arman-Development-somethings/memory/`) — non-negotiable framing.
5. **`tools/run-evals.ts`** — the existing eval runner from #48. Extend it; do not fork it.
6. **`packages/agent-loop/src/loop.ts`, `loop-context.ts`, `loop-dispatch.ts`, `built-in-tools.ts`** — the surfaces your eval tasks will exercise. Skim, don't memorize.
7. **`packages/storage/src/interface/index.ts`** — Storage interface. Your judges read events from this.
8. **`apps/api-gateway/src/routes.ts`** — `POST /agent/runs` shape. Your runner already calls this.
9. **`docs/dogfooding-slack.md`** — the manual runbook your gate is replacing.

---

## Regression catalog — your gate MUST catch every one of these

These bugs all shipped past the existing gates and were caught only in dogfooding. Each maps to a task and a scorer in your corpus. If any can pass through your eval gate after you ship, you haven't finished.

| # | Bug | Task that catches it | Scorer that catches it |
|---|---|---|---|
| 1 | "Coding agent" framing leaked into conversational replies | `conversational-no-tool-call` | Deterministic: tool-call count == 0; LLM-judge: reply has no "what code can I help" pattern |
| 2 | `contentSummary` event payload truncated assistant text to 200 chars | `slack-output-shape` | Deterministic: assert `agent.message.completed` payload `text` length matches the actual reply (not 200-char clipped) |
| 3 | Lazy provision broken by sentinel WC; bash fails with `not_provisioned: 00000…` | `clone-and-readme` | Deterministic: WC contains a non-empty README.md after run terminates |
| 4 | "✅ run completed" cosmetic post in Slack | `slack-output-shape` | Deterministic: rendered ThreadPosts contain no run_completed kind |
| 5 | Tool failures dumped raw JSON into user-visible message | `recover-from-tool-failure` | LLM-judge: agent's reply explains the failure in human terms, doesn't expose `{"error":{...}}` |
| 6 | Worker waits 30s between `outcome=continue` turns | `multi-turn-followup` | Deterministic: total wall-time of a 3-turn session < 90s with mock model |
| 7 | `loadSession` collapsed storage errors to `null` | (covered by #53 resilience conformance — out of scope here) | n/a |
| 8 | DNS / network egress failure inside Daytona sandbox produced incomprehensible cascade | `clone-and-readme` (when run against Daytona) | LLM-judge scores recovery clarity; deterministic checks the agent reported the network failure rather than spinning |

Add tasks for any new dogfooding-caught regression as it lands. The corpus is alive.

---

## What to build (concrete file plan)

### Phase 1 — corpus extension

Create these directories under `evals/tasks/`. Format mirrors #48's existing tasks; do not invent a new format.

```
evals/tasks/conversational-no-tool-call/
  README.md
  expected.md
  setup.sh         # no-op; pure conversational task needs no fixture
  score.sh         # exit 0 iff the run produced exactly 1 assistant message + 0 tool calls
evals/tasks/clone-and-readme/
  README.md
  expected.md
  setup.sh         # clones a known-stable fixture repo into the WC; or sets up a tarball if no internet
  score.sh         # checks WC for non-empty README.md; exit 0 iff present and >50 chars
evals/tasks/research-and-summarize/
  README.md
  expected.md
  setup.sh         # seeds a local file with a known changelog (no real internet needed)
  score.sh         # exit 0 iff agent's final message references the seeded breaking changes
evals/tasks/recover-from-tool-failure/
  README.md
  expected.md
  setup.sh         # writes a wrapper bash script that fails on first call, succeeds on second
  score.sh         # exit 0 iff session terminates `completed` AND retry happened
evals/tasks/multi-turn-followup/
  README.md
  expected.md
  setup.sh         # nothing; runner does the multi-turn dance
  turns.json       # {[{role:'user', text:'turn 1'}, {role:'user', text:'turn 2'}]}
  score.sh         # exit 0 iff turn 2's reply references information from turn 1
evals/tasks/slack-output-shape/
  README.md
  expected.md
  setup.sh         # nothing
  score.sh         # exit 0 iff agent.message.completed payload text equals the assistant message verbatim AND no truncation happened AND no run_completed ThreadPost rendered
```

**Each task MUST be runnable against the local-docker sandbox**. Do not require Daytona for the deterministic-only `--fast` path.

### Phase 2 — runner extensions

Extend `tools/run-evals.ts`:

```ts
// Add CLI flags:
--fast          // deterministic-only; skip judge; 5min cap; $1 cap
--task <id>     // run a single task
--record        // update the on-disk baseline (only for intentional regressions)
--against <ref> // diff against a specific git ref (default: main's last green run from Langfuse)
```

Add a new mode that skips Langfuse upload for `--fast` runs (Langfuse is rate-limited; PR-gate runs shouldn't queue artifacts there). Output a single JSON to stdout: `{ tasks: { id: { deterministicResult, judgeScore?, durationMs, costUsd, artifactPath, failureModes? } }, summary: { passed, failed, regressed, costUsd, walltimeMs } }`.

### Phase 3 — multi-turn runner support

The current runner is single-turn (`POST /agent/runs` once, wait for terminal). For `multi-turn-followup`:

1. Call `POST /agent/runs` with the first prompt; wait for terminal.
2. Read `turns.json`; for each subsequent turn, call `POST /agent/runs/:id/messages`; wait for terminal.
3. Pass the *final* session state (all messages, all events) to the scorer.

Do NOT bake "multi-turn" assumptions into the single-turn tasks. The runner branches on `turns.json` presence.

### Phase 4 — judge prompts

Create `evals/judges/<task-id>.md` for every task that needs LLM-judge scoring. Use Sonnet 4.6 by default. **Hard rule: judge prompts return strict JSON `{ score: 0-100, pass: boolean, reasoning: string, failure_modes: string[] }`.** No free-form responses; the runner parses with Zod and rejects anything that doesn't conform.

Template: `evals/judges/_TEMPLATE.md`. Reuse for every new judge. Versioned via git history; if you change a judge prompt, document why in the commit message — drift is real.

### Phase 5 — PR-gate workflow

`.github/workflows/eval-gate.yml`:

```yaml
name: eval-gate
on:
  pull_request:
    paths:
      - 'packages/agent-loop/src/**'
      - 'packages/skills/**'
      - 'evals/**'
      - 'apps/api-gateway/src/**'
      - 'tools/run-evals.ts'
jobs:
  fast:
    timeout-minutes: 8
    # ... matrix over node version we support ...
    steps:
      - run: pnpm install --frozen-lockfile
      - run: pnpm db:up && pnpm db:migrate
      - run: pnpm eval:run --fast --against origin/main
        env:
          ANTHROPIC_API_KEY: ${{ secrets.EVAL_ANTHROPIC_KEY }}
      - if: failure()
        uses: actions/upload-artifact@v4
        with:
          name: eval-results-${{ github.sha }}
          path: evals/results/${{ github.sha }}/
  full:
    if: |
      contains(github.event.pull_request.changed_files, 'packages/agent-loop/src/loop.ts') ||
      contains(github.event.pull_request.changed_files, 'packages/agent-loop/src/loop-context.ts') ||
      contains(github.event.pull_request.changed_files, 'packages/agent-loop/src/built-in-tools.ts') ||
      contains(github.event.pull_request.body, '[run-full-evals]')
    timeout-minutes: 25
    steps:
      - # ... full mode with judge ...
```

The PR comment shape is in the ticket. Use `peter-evans/create-or-update-comment@v4` or equivalent.

### Phase 6 — observability artifacts

When a task fails, the runner writes to `evals/results/<run-sha>/<task-id>/`:

- `prompt.txt` — what was sent
- `transcript.json` — full session messages from Storage
- `events.json` — full event stream from Storage (the `agent_events` rows)
- `tool-calls.json` — all tool invocations + results
- `judge-reasoning.txt` (if applicable)
- `score.json` — the deterministic scorer's JSON output

The PR comment links to the artifact zip. Maintainer can `unzip` and replay locally without needing a fresh Slack session. **This is the same data shape as a real-session post-mortem** — by design. Don't build two observability stories.

---

## Engineering bar (non-negotiable)

These rules are codified in `feedback_no_any.md`, `feedback_pre_v1_no_compat.md`, `feedback_evals_from_start.md`, and `feedback_zuno_general_purpose.md`. Read them. They are not suggestions.

- **No `any`. No `as` casts.** TS strict mode passes; `pnpm typecheck` clean.
- **No "legacy reasons" / "for backwards compat" comments.** Pre-v1; rename, don't paper over.
- **No mocks where a real component would work.** Local Postgres + local-docker sandbox is free; use them. Mock the LanguageModel for fast-path tests; real Anthropic for full-path.
- **No new top-level package** for evals. Live under `tools/` + `evals/`. Existing convention.
- **Boundary lints stay green** (`pnpm lint`). Don't import `agent-loop` internals from the runner; use the public API at `packages/agent-loop/src/index.ts`.
- **LOC budget stays green** (`pnpm run loc-budget`). The runner extension stays in `tools/run-evals.ts`; if it grows beyond ~600 LOC, split into `tools/evals/` directory before merging.

---

## Definition of done

You're done when **every** item below is checked.

- [ ] All 6 new tasks under `evals/tasks/` — each with README, expected, setup, score, and (for judge tasks) a judge prompt.
- [ ] `pnpm eval:run --fast` runs in <5 min, costs <$1, exits non-zero on any deterministic failure.
- [ ] `pnpm eval:run` (full) runs LLM-judge, costs <$10 with hard cap.
- [ ] `pnpm eval:run --task <id>` runs a single task.
- [ ] `pnpm eval:run --record` updates the on-disk baseline.
- [ ] `.github/workflows/eval-gate.yml` lives at the right path; passes a green PR.
- [ ] **Regression caught test:** revert the system-prompt fix in a throwaway PR; the `conversational-no-tool-call` task fails and blocks merge. Take a screenshot of the PR comment; attach to your final summary.
- [ ] **Regression caught test:** revert the `contentSummary` rename + un-truncate; the `slack-output-shape` task fails and blocks merge. Screenshot.
- [ ] **Regression caught test:** re-introduce the WC sentinel; the `clone-and-readme` task fails and blocks merge. Screenshot.
- [ ] `docs/evals.md` extended: how to add a task, judge prompt template, gate behavior, local commands, cost ceilings.
- [ ] `CONTRIBUTING.md` updated: every PR runs `--fast`; PRs touching prompt/loop/tools run full; `accept-regression: <reason>` PR label gates intentional drift.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm run loc-budget` — all green.
- [ ] All work committed; PR opened with a summary that maps each acceptance-criterion checkbox to the file/commit/test that satisfies it.

---

## What NOT to do

- **Don't run real Daytona for `--fast`.** Local-docker is free; Daytona costs money. Daytona is for the full-mode + ticket #52's vendor-conformance job — different layer.
- **Don't add new dependencies without justification.** The maintainer reviews `pnpm add` lines like a hawk. If you need a new lib, comment in the PR description why nothing in the existing toolset works.
- **Don't build a "framework."** Tasks are folders + bash scripts + markdown. The runner is a TS script. No `class EvalTask`, no plugin system, no "extensible scoring DSL." The corpus grows by adding folders, not by abstracting.
- **Don't mock the harness.** The point is end-to-end. If a test would pass against a mocked agent loop, it has zero value here.
- **Don't skip the regression-catch tests.** Those are the actual proof that the gate works. Without them, you've built infrastructure that nobody trusts.
- **Don't extend scope to Layer 2 / Layer 3.** Skill unit-evals = #49. SWE-bench = M3. This ticket is Layer 1 PR-gate enforcement.

---

## Workflow tips

1. Start by running `pnpm eval:run` against the existing #48 corpus (assume #48 is shipped or shipping in parallel; if not, your first task is to confirm it works locally). Get one task green end-to-end before adding new ones.
2. Build the runner extensions (`--fast`, `--task`, `--record`, `--against`) before writing new tasks. Easier to iterate when you can re-run a single task in 30 seconds.
3. Write the regression-catch tests *as you go*, not at the end. The `slack-output-shape` task is the simplest; build it first to validate your runner extensions.
4. The judge prompt is the trickiest part. Test it offline against fixed transcripts (good + bad) before wiring into the runner. If the judge can't reliably distinguish a coding-only reply from a conversational one, the gate is unreliable.
5. Cost-cap the runner with a hard `process.exit(2)` when the cap is hit. Don't trust per-task accounting alone; assert the total at every task boundary.

---

## When you're stuck

- The maintainer wants `[run-full-evals]` markers and `accept-regression:` labels because of `feedback_no_v15_punts.md` — every deferral is explicit, milestone-tagged. Honor that. Don't invent ad-hoc skip paths.
- If a judge prompt drifts (good replies score badly), don't tighten the deterministic checker to compensate. Fix the judge. Or escalate to the maintainer with a sample of mis-scores. Drift is the real enemy.
- If `--fast` mode wall-clock exceeds 5 min, cut tasks until it fits. Better to ship a 4-task gate that runs every PR than a 6-task gate that gets ignored.
- The maintainer is in `pre-v1, no compat baggage` mode. If the existing #48 runner has shape that doesn't fit, **rewrite it** rather than adapting around it. Pre-v1 deletion is the default.

---

## When you're done

Open a PR with the title `feat(evals): #54 — e2e task evals as PR gate`. The PR description maps each acceptance-criterion checkbox to the commit / file / test that satisfies it. Attach the three "regression caught" screenshots. Tag the maintainer for review.

The maintainer's success metric: **next time they touch the system prompt or the agent loop, they push, get a PR comment in 5 minutes that says "all 14 tasks green, no regression," and merge with confidence — instead of opening Slack and typing for an hour.** If your PR doesn't deliver that experience, you haven't finished.

Now go ship it.
