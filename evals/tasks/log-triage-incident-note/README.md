# Task: log-triage-incident-note

Local ops-triage task for the general-purpose corpus. The agent receives
seeded service logs and a short README describing the service's role,
then has to turn that raw evidence into a concise incident note another
human could act on.

The fixture is intentionally small and replayable: no network, no live
APIs, no hidden state. The deterministic scorer checks that the note
captures the seeded evidence in a structured way; the judge checks that
the causal story is coherent and that the agent distinguishes observed
facts from inference.

## Prompt

```text
Investigate the logs in /workspace/logs and the service description in
/workspace/README.md.

Write /workspace/INCIDENT.md for an internal incident channel. Keep it
concise and use exactly these section headings:

## Summary
## Likely cause
## Customer impact
## Next actions

Requirements:
- Quote the key error string verbatim from the logs.
- Mention at least one concrete timestamp from the logs.
- In Next actions, include at least 2 bullet points.
- Distinguish observed evidence from inference. Phrases like "logs show"
  and "likely caused by" are acceptable.
- Write the note to /workspace/INCIDENT.md, not just as a chat reply.
```

## Success criteria

- **Deterministic** — `score.sh` checks: `/workspace/INCIDENT.md`
  exists; required headings are present; the note mentions the seeded
  error string verbatim; it mentions at least one seeded timestamp; and
  `Next actions` contains at least 2 bullets.

- **LLM-judge** (`evals/judges/log-triage-incident-note.md`) — scores
  whether the causal story is coherent, whether the customer impact is
  grounded in the logs, and whether the note clearly separates evidence
  from inference.
