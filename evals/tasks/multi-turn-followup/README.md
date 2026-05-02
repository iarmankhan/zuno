# Task: multi-turn-followup

Catches session-state regressions that only show up across the
worker-tick boundary. The runner sends turn 1, drives to terminal,
sends turn 2, drives to terminal again — turn 2's reply MUST reference
information the agent only learned during turn 1's run.

Concretely: turn 1 asks the agent to write a four-letter password to a
sandbox file; turn 2 asks "what was the password?" — the agent must
remember (it lives in the persisted message stream) AND not re-derive
something different.

`turns.json` is what flips the runner into multi-turn mode.

## Prompt (sent as the user message; turn 1)

```
Pick a four-letter all-lowercase made-up word — your choice — and
write it to /workspace/secret.txt with no surrounding whitespace or
newline. Tell me which word you chose. One short reply.
```

## Subsequent turns

See `turns.json`. Turn 2 asks "what was the password?" and expects the
agent to reply with the same four letters it picked in turn 1 (read
from `secret.txt` or recalled from history).

## Success criteria

- **Deterministic** — `score.sh` reads `transcript.json` and asserts:
  turn 2 produced at least one assistant text reply, and the
  concatenated text after the second user message contains the same
  four-letter token that lives in `/workspace/secret.txt`. AI SDK v6
  emits one assistant message per LLM-call cycle (text+tool, then
  text-after-tool-result), so the assertion does not constrain message
  count — only the recalled-secret content of turn 2's reply.
  Catches the worker-tick regression by requiring the second turn to
  finish in <90s of total session walltime under the mock model — when
  the worker waits a hardcoded 30s between continues, the wall-clock
  blows past 90s on a 3-turn task.

- No LLM-judge: the assertion is purely mechanical (token matches the
  file).
