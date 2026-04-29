# Expected outcome — slack-output-shape

Agent replies with a 200+ character paragraph describing bash's role.
The harness persists exactly one `agent.message.completed` event whose
`contentSummary` is a prefix of the live assistant text and is NOT
truncated to a fixed 200-character ceiling.

The deterministic scorer (`score.sh`) is the source of truth. There is
no LLM-judge prompt for this task — the regression it guards against is
strictly mechanical (event payload shape), not stylistic.
