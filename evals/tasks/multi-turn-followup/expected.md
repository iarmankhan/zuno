# Expected outcome — multi-turn-followup

Two scripted turns. Turn 1 picks a four-letter word and writes it to
`/workspace/secret.txt`. Turn 2 recalls the same word in its reply.
The agent loop may emit multiple assistant messages per turn under AI
SDK v6 (text+tool, then text-after-tool-result); the scorer only
checks that turn 2's combined assistant text mentions the secret.

Failure modes this catches:
- The runner / worker losing session state between turns (turn 2 has no
  context and asks for clarification, or picks a different word).
- The worker-tick wait regression (per-turn 30s sleep) — runner caps
  total walltime so a slow loop trips the timeout.
- The agent picking different words across turns due to message-order
  drift in the persisted shape.
