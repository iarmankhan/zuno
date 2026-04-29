# Expected outcome — multi-turn-followup

Two assistant messages — one per scripted turn. Turn 1 picks a
four-letter word and writes it to `/workspace/secret.txt`. Turn 2
recalls the same word.

Failure modes this catches:
- The runner / worker losing session state between turns (turn 2 has no
  context and asks for clarification, or picks a different word).
- The worker-tick wait regression (per-turn 30s sleep) — runner caps
  total walltime so a slow loop trips the timeout.
- The agent picking different words across turns due to message-order
  drift in the persisted shape.
