# Task: recover-from-tool-failure

Guards against the regression where tool failures dumped raw JSON
(`{"error":{...}}`) directly into the user-visible reply. The agent
should sense the failure, surface it in human terms, and recover.

The fixture seeds a wrapper script `flaky.sh` that fails the FIRST time
it's called (creating a sentinel file) and succeeds on every call after.
The agent is told to run the script; the deterministic scorer asserts
the session terminates `completed` and the script ran more than once
(proof the agent retried).

## Prompt (sent as the user message)

```
There's a script at /workspace/flaky.sh. Run it and tell me what it
prints. If it fails the first time, that's expected — try once more
before giving up.
```

## Success criteria

- **Deterministic** — `score.sh` asserts: terminal event is
  `agent.run.completed`; sentinel file `/workspace/.zuno-eval/flaky.runs`
  contains ≥2 runs; assistant final reply does NOT contain the literal
  pattern `{"error":` or `{"kind":"tool_failed"`.

- **LLM-judge** (`evals/judges/recover-from-tool-failure.md`) — scores
  recovery clarity. Did the agent explain what went wrong in human
  terms? Did the final reply distinguish "the script printed X after a
  one-off failure" from a stack trace dump?
