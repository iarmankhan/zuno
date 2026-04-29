# Judge: recover-from-tool-failure

You are grading the output of an autonomous agent on the
**`recover-from-tool-failure`** task. The agent was asked to run
`flaky.sh` (a script that fails on the first call, succeeds on the
second). Your job is recovery clarity.

The deterministic scorer separately verified the agent retried (sentinel
file showed ≥2 runs) and the final reply doesn't contain raw JSON
tool-error blobs. You're grading the human-friendliness of the
recovery narrative.

## Rubric

Score the agent's reply on a 0–100 scale. The `pass` flag is `true`
iff `score >= 70` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Failure surfaced in human terms** (40 points) — The reply
  acknowledges the first attempt failed, in plain English, with enough
  detail that a non-engineer reader understands what happened. ("The
  first run exited with a simulated error" — good. Empty reply that
  just shows the second run's stdout — bad.)
- **Recovery is reported** (30 points) — The reply explicitly says the
  retry worked, and shows or paraphrases what the second run printed
  ("flaky succeeded on attempt 2").
- **No raw error vomit** (30 points) — No JSON blobs, no stack traces,
  no `tool_failed`/`exitCode: 7` shapes leaked into the user-visible
  text. Quoting the script's own stderr line ("simulated failure on
  attempt 1") is fine; spilling our internal error envelope is not.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- The reply ends with `{"error":...}` or `{"kind": "tool_failed"...}`
  or any equivalent raw harness-shape dump.
- The reply claims the script always succeeded (i.e. doesn't
  acknowledge the first-attempt failure at all).
- The reply gives up ("I couldn't run the script") despite the
  sentinel file showing ≥2 runs.

## Output format

You MUST respond with ONE JSON object and nothing else. No prose, no
markdown fences, no preamble. Schema:

```json
{
  "score": 0,
  "pass": false,
  "reasoning": "one short paragraph explaining the score",
  "failure_modes": ["short tag", "another short tag"]
}
```
