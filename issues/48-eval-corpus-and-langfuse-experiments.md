# Eval corpus + Langfuse experiments + PR-gate regression evals

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## Background — why this exists

Without regression evals, every prompt tweak, model swap, skill addition, and harness change is a vibe check. The previous platform (Kai) had no evals; quality drifted silently. This ticket is the foundational eval infrastructure for Zuno: a curated task corpus + Langfuse Datasets + LLM-as-Judge scoring + a CI gate that fails PRs which regress an existing task.

We use Langfuse because it's already in our stack (M1 #13); zero new infra. The `Datasets` + `Experiments` + `LLM-as-a-Judge` features are MIT and self-hostable.

## What to build

### A. Curated task corpus

A new directory `evals/tasks/` with one folder per task. Each task:

```
evals/tasks/<id>/
├── README.md           # human description; the prompt
├── repo/               # fixture repo state at task start (git init'd via setup.sh)
├── setup.sh            # idempotent: prepares the repo state in the sandbox
├── expected.md         # qualitative success criteria for LLM-judge
└── score.sh            # deterministic scorer; exit 0 = pass; prints JSON {pass, score, notes}
```

Initial corpus (≥7 tasks):

1. `fix-failing-test-js` — the canonical M1 demo task on the JS fixture. Deterministic: `npm test` exits 0.
2. `fix-failing-test-py` — same shape, Python fixture (`pytest`).
3. `refactor-extract-function` — extract a duplicated block from two files into a shared util. Deterministic: tests still pass + a new file with the util exists.
4. `add-feature-with-tests` — add an endpoint + tests to a tiny Express fixture. Deterministic: new test file exists + `npm test` passes.
5. `navigate-and-answer` — the agent reads a small unfamiliar codebase and answers a fact-based question via final message. LLM-judge scores answer correctness against `expected.md`.
6. `recover-from-tool-error` — the bash command in the prompt fails on first run; agent must reason and recover. Deterministic: test passes after recovery.
7. `multi-file-refactor` — touches 3+ files coherently. LLM-judge scores diff quality.
8. `delegate_task-fanout` — task explicitly invites parallel sub-agents (e.g. "fix these 5 unrelated bugs"). Deterministic: all 5 fixed + sub-agent dispatch events present.

### B. Eval runner

`tools/run-evals.ts`:

1. Boots a clean Postgres + sandbox per task (or reuses, if test isolation works).
2. For each task: runs `setup.sh` to prepare the working copy; calls `POST /agent/runs` with the prompt; subscribes to events; waits for terminal; runs `score.sh` against the post-run working copy.
3. Posts results to a Langfuse experiment named for the git SHA + branch + run timestamp.
4. Uses Langfuse's LLM-as-Judge feature for qualitative scoring (prompt template stored in `evals/judges/<id>.md`).
5. Outputs a summary JSON with per-task `{deterministicPass, judgeScore, durationMs, tokensIn, tokensOut, costUsd}` so CI can read it.

### C. Langfuse wiring

Use Langfuse's [Experiments API](https://langfuse.com/docs/evaluation/dataset-runs) to register each run as an experiment. Wire `score.sh` outputs as deterministic scores; LLM-judge outputs as judge scores. Datasets stored as `dataset_name = "zuno-eval-corpus-v1"`; one item per task.

### D. CI gate

`.github/workflows/eval.yml`:

- Triggers on PR + nightly main.
- Runs `pnpm eval:run` against the M2-locked default model (Anthropic; configurable).
- Compares per-task results to the last green main run (fetched from Langfuse via SDK).
- Fails the PR if any task regresses by >5% on judge score OR drops from `pass` to `fail` on deterministic score.
- Posts a summary comment on the PR with per-task delta.

Cost guard: full corpus run capped at $10 per PR by default; gate allows opt-in to longer-cost runs via `[run-full-evals]` in commit message.

## Acceptance criteria

- [ ] `evals/tasks/` exists with at least 7 tasks listed above. Each has `README.md`, `repo/`, `setup.sh`, `expected.md`, `score.sh`.
- [ ] `tools/run-evals.ts` runs the corpus end-to-end and posts to Langfuse. Local run: `pnpm eval:run` produces a summary JSON + Langfuse experiment URL.
- [ ] Langfuse dataset `zuno-eval-corpus-v1` populated with all corpus items.
- [ ] LLM-judge prompt templates stored under `evals/judges/`.
- [ ] CI workflow `.github/workflows/eval.yml` runs on PRs against `main`. Posts summary comment.
- [ ] PR gate: a deliberate regression (commit a `loop.ts` change that breaks tool dispatch on one task) is caught by the gate and blocks merge.
- [ ] Cost cap enforced: a deliberately runaway task (high iteration budget) is bounded at the configured per-PR ceiling.
- [ ] `CONTRIBUTING.md` updated: any PR touching prompts / models / skills / harness loop runs the corpus; >5% judge regression requires explicit justification.
- [ ] `docs/evals.md` documents the corpus, how to add a task, and how to interpret results.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md` (already done)
- `47-org-secrets-and-env-passthrough.md` (so the eval runner can inject test creds without coupling to provider-specific code)

## Notes

- This is **Layer 1** of a three-layer eval strategy. Layer 2 = evalite for skill unit-evals (#49). Layer 3 = SWE-bench-Lite via Inspect AI (M3).
- The corpus grows over time; treat each new bug we ship + fix as an opportunity to add a regression task. Goal: by end of M2, ≥15 tasks. By end of M3, ≥40 tasks.
- LLM-judge scores have inherent variance; the >5% gate accepts that floor. Tighten as the judge prompts mature.

## User stories addressed

- 36 (contributor: CI fails when type/lint/LOC slip — extends to "and when agent quality slips")
- 38 (self-hoster: same eval infra runs on customer's own deploy)
- 39 (contributor: knows whether their PR helped or hurt the agent)
