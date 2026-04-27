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
