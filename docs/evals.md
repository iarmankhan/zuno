# Evals — discipline + how to run

Evals are foundational infrastructure in M2. The previous platform (Kai)
shipped without them and quality drifted silently. Every prompt change,
model swap, skill addition, and harness change in Zuno is measurable — or
it doesn't ship.

This doc is the operating manual: what runs when, what gates a merge,
what costs money. The full corpus + Langfuse experiment wiring lands in
**#48** (regression evals) and **#49** (evalite skill / sub-agent unit
evals).

## Test command surface

| Command | What it runs | Cost | Gate |
|---|---|---|---|
| `pnpm test` | Every package's unit + integration test suite. Vendor-gated suites SKIP when their flag isn't set. | Free | Pre-merge sanity |
| `pnpm test:vendors` | Same as above with `RUN_REAL_VENDOR=1` set. Currently this lights up the Daytona conformance suite (17 specs, ~$0.05–0.15/run). | $ — bills Daytona | Opt-in; not in CI yet |
| `pnpm eval:run` *(post-#48)* | Regression eval corpus against current HEAD. LLM-as-Judge + deterministic scoring. Hard cap $10/run enforced inside the runner. | $ — bills the model provider + Langfuse self-host | Manual pre-merge for prompt/skill/model changes |

## Discipline rule

A merge is allowed iff **either**:

1. The new code does NOT touch a system prompt, model factory, skill body,
   compaction prompt, or harness loop file, **OR**
2. `pnpm eval:run` was executed at HEAD and the score delta vs the last
   green main run is ≤ 5% on every judge dimension.

A regression > 5% on a judge dimension requires an explicit "WHY this is
acceptable" line in the PR description. No silent regressions.

## Vendor secrets via `.env`

Vitest doesn't auto-load `.env`. Vendor-gated package configs (currently
`packages/sandbox-daytona/vitest.config.ts`) read the workspace-root
`.env` at config-load time and surface only the keys they consume so
unrelated entries (DB URLs, model API keys, …) never leak into a vendor
test's `process.env`.

To run vendor tests locally:

```sh
# .env contains DAYTONA_API_KEY=dtn_… (gitignored)
pnpm test:vendors
```

To run only one vendor's suite:

```sh
pnpm --filter @zuno/sandbox-daytona test
```

## CI status

Currently **local-only**. `pnpm eval:run` (post-#48) is the manual
pre-merge check. When remote CI is set up, the next-session work is to
add `.github/workflows/eval.yml` that runs `pnpm eval:run` on every PR
and fails the merge on a > 5% judge regression. The runner is the
durable artifact; the workflow is glue.

## Three layers (full picture)

- **Layer 1 — regression evals** (`#48`, this doc, the eval corpus +
  Langfuse experiments). Whole-pipeline runs against the curated task
  corpus. Slow, expensive, high-signal.
- **Layer 2 — skill / sub-agent unit evals** (`#49`, evalite). Tight
  per-PR feedback on individual skills + delegate_task briefs. Cheap.
- **Layer 3 — SWE-bench-Lite via Inspect AI** (M3). Nightly, big.

This doc captures Layer 1 and Layer 2. Layer 3 lands when a customer's
benchmark target makes it load-bearing.

## Layer 1 runner — anatomy

The runner lives at `tools/run-evals.ts`. Invoked via `pnpm eval:run`.

**What it does, step by step:**

1. Loads `.env` from the workspace root (real shell env wins on
   collision so CI overrides keep working).
2. Validates required keys — `MODEL_API_KEY` for Anthropic / OpenAI;
   `GCP_PROJECT` + `GCP_LOCATION` for Vertex.
3. Boots a clean Postgres via testcontainers; applies migrations; seeds
   the dev org + user sentinels.
4. Boots the configured sandbox driver (`SANDBOX_KIND`; defaults to
   `local-docker` to keep eval runs free; `daytona` is opt-in and bills).
5. For each task under `evals/tasks/*`:
   - Provisions a fresh working copy.
   - Uploads the task's `repo/` contents to `/workspace`.
   - Runs `setup.sh` inside the working copy.
   - Appends the prompt as a user message + drives the agent loop until
     the session is `done` or `failed`.
   - Sums `tokensIn` + `tokensOut` from `agent.run.cost_update` events
     and computes cost from `EVAL_COST_PER_M_TOKENS_IN/OUT` (Anthropic
     Sonnet rates by default).
   - Uploads `score.sh` + runs it; parses the last `{...}` line as the
     scorer JSON.
   - Destroys the working copy.
6. Aggregates results, writes `evals/runs/<ISO>-<SHA>.json`.
7. Exits 0 only if every task passed; otherwise exits 1.

**Cost cap.** `EVAL_COST_CAP_USD` (default $10) is checked before each
task starts. Tasks past the cap are marked `skipped: true` with a
`skipReason`. The runner still writes the summary so a CI gate has full
visibility into what was deferred.

**Per-task knobs (env):**

- `EVAL_ITERATION_BUDGET` — default 25 turns.
- `EVAL_TASK_TIMEOUT_MS` — default 600_000 (10 min).
- `EVAL_COST_PER_M_TOKENS_IN` / `EVAL_COST_PER_M_TOKENS_OUT` — model
  per-million-token rates; defaults match Anthropic Sonnet 4.5
  ($3 / $15). Override for OpenAI / Vertex when running those providers.

## Adding a task

```
evals/tasks/<id>/
├── README.md       # Has a `## Prompt` section with a fenced code block
├── repo/           # Fixture state — uploaded to /workspace verbatim
├── setup.sh        # Idempotent prep step run inside the sandbox
├── expected.md     # Human-readable success criteria (judge-input or doc)
└── score.sh        # Prints {pass, score, notes} JSON; ALWAYS exits 0
```

`README.md` MUST contain a `## Prompt` heading followed by a fenced code
block — the runner extracts the first such block as the user message.

`score.sh` MUST print exactly one line of JSON to stdout matching the
shape `{"pass": bool, "score": number, "notes": string}`. Do NOT use
`set -e` if you need to capture a failing command's output via `$()` —
bash will abort the assignment before `$?` lands. Always exit 0 from
the wrapper; the `pass` field is the source of truth.

The corpus grows over time. Every regression we ship + fix is an
opportunity to add a new task. Goal per the parent ticket: ≥15 by M2
end, ≥40 by M3 end. Currently shipping with 1 seed task to prove the
pipeline; growing the corpus is its own ongoing thread.

## Langfuse posting (deferred)

The original `#48` brief lands `dataset_name = "zuno-eval-corpus-v1"`
with experiment posts per run. Wiring that here required a running
Langfuse instance, which most local dev setups don't have. The runner
emits all the data (per-task + aggregate) to a local JSON; pushing to
Langfuse is a thin layer on top once a Langfuse host is configured.
Tracked as a follow-up.

## CI status — local-only today

`pnpm eval:run` is the manual pre-merge check. When remote CI is set
up, the next-session work is to add `.github/workflows/eval.yml` that
runs the runner on every PR and fails the merge on a > 5% judge
regression. The runner is the durable artifact; the workflow is glue.
