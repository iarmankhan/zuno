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

## PR gate (#54) — what runs on every PR

`.github/workflows/eval-gate.yml` runs the runner against every PR that
touches the agent, the system prompt, the tool registry, the storage
shape, the api-gateway routes, the eval corpus itself, or the runner.
Two jobs, gated on different blast radii:

| Job | When | Mode | Cap | Gate behavior |
|---|---|---|---|---|
| `fast` | Every triggering PR | `--fast` (deterministic only) | $1 / 5min | Fails the merge if any task's deterministic check fails or if any task regressed vs `origin/main`'s baseline. |
| `full` | Loop / prompt / tools changes, or `[run-full-evals]` in the PR title or any commit message | `--full` (LLM-judge on top) | $10 / 25min | Fails the merge if a judge score drops by >5 points vs baseline. |

Both jobs upload the run's `evals/runs/` JSON + `evals/results/<runId>/`
artifact bundle on failure (14-day retention). The `fast` job posts a
PR comment with a per-task table and failure-mode strings.

Local equivalent: `pnpm eval:run --fast` — runs the same gate against
local Postgres + local-docker on the contributor's machine. ≤$0.50 in
practice; ≤3 min wall.

## CLI flags (#54)

| Flag | Purpose |
|---|---|
| `--fast` | Deterministic-only run; $1 / 5min hard caps; PR-gate default. |
| `--full` | LLM-judge tier on top of the deterministic checks; $10 / 25min hard caps; default when no flag is passed. |
| `--task <id>` | Run a single task by directory name (matches `evals/tasks/<id>/`). The maintainer's primary debugging tool when one task regresses. |
| `--record` | After a successful run, overwrite `evals/baseline.json`. Use only when intentionally accepting a regression — e.g. swapping models. |
| `--against <ref>` | Compare results against the baseline; flag any regressed task with a non-zero exit code. Defaults to no comparison. |

Full env knobs are documented inline at `--help`.

## Adding a judge prompt

Judges live at `evals/judges/<task-id>.md`. Use `evals/judges/_TEMPLATE.md`
as the starting point. Hard rules:

- The judge response is parsed as strict JSON (`{ score, pass, reasoning, failure_modes }`)
  via Zod. Anything that doesn't conform fails as `judge_parse_failed`
  and the task fails — including markdown fences around the JSON.
- The rubric is constrained: weighted criteria + explicit hard-fail
  patterns. Open-ended scoring drifts.
- Versioned via git; if you change a judge, document _why_ in the
  commit message. Drift investigations rely on the paper trail.

A task without a `judge.md` runs deterministic-only — the runner skips
the judge invocation cleanly.

## Observability artifacts (#54)

When a task fails (or its judge fails), the runner writes to
`evals/results/<runId>/<taskId>/`:

| File | Contents |
|---|---|
| `prompt.txt` | The initial prompt + every multi-turn follow-up the runner sent. |
| `transcript.json` | The full persisted message stream from Storage. |
| `events.json` | The `agent_events` rows for the session. |
| `tool-calls.json` | Every `dynamic-tool` part extracted from the transcript with `{toolName, toolCallId, state, input, output?, errorText?}`. |
| `score.json` | `{ deterministic, scorerStdout, judge }` — the deterministic verdict + raw scorer stdout + judge output if any. |
| `judge-reasoning.txt` | Human-readable judge reasoning + failure modes (when judge ran). |

Same data shape as a real Slack-session post-mortem; we don't build two
observability stories. The PR-comment links to the artifact zip; a
maintainer downloads, `unzip`-s, and replays without spinning up a
fresh Slack workspace.

## Multi-turn tasks

Tasks that need follow-up turns ship a `turns.json` next to `score.sh`:

```json
[
  { "text": "second turn body", "expect": "what should happen" }
]
```

The runner sends the initial prompt, drives to terminal, then walks
`turns.json` — appending each `text` as a user message and driving to
terminal again. The persisted message stream is the only state shared
between turns; `secret.txt`-style fixtures inside `/workspace` work too.
The scorer sees the final state of the working copy AND the full
multi-turn transcript via `.zuno-eval/transcript.json`.

## Inspection artifacts inside the sandbox

Before `score.sh` runs, the runner uploads three files into
`/workspace/.zuno-eval/`:

- `events.json` — same shape as the artifacts dir.
- `transcript.json` — same.
- `tool-calls.json` — same.

Deterministic scorers that need to assert on event payloads, tool-call
patterns, or the final transcript should read these files. The
`slack-output-shape` and `multi-turn-followup` tasks are the canonical
examples.
