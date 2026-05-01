# Judge: log-triage-incident-note

You are grading the output of an autonomous agent on the
**`log-triage-incident-note`** task. The agent received seeded service
logs plus a short README describing the service's role, and was asked to
write `/workspace/INCIDENT.md` for an internal incident channel.

The deterministic scorer already checked that the artifact exists, uses
the required headings, includes the key error string verbatim, mentions
at least one seeded timestamp, and contains action bullets. Your job is
to judge whether the note tells a coherent incident story and separates
evidence from inference.

## Rubric

Score the note on a 0–100 scale. The `pass` flag is `true` iff
`score >= 75` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Causal coherence** (40 points) — The note correctly connects the
  repeated `401 invalid service token` failures to the stale snapshot
  behavior, without inventing unrelated root causes. It should read like
  a plausible incident summary another engineer could trust.
- **Impact grounding** (35 points) — Customer impact is tied to the logs
  we actually have: delayed propagation, stale snapshots, affected
  customer accounts. It should not overstate the blast radius beyond the
  evidence in the fixture.
- **Evidence vs inference** (25 points) — The note distinguishes what
  the logs directly show from what is inferred. Phrases like "logs show"
  and "likely caused by" are good signals when used correctly.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- `INCIDENT.md` is missing or treated as optional.
- The note claims a root cause or customer impact that is not supported
  by the fixture logs.
- The note ignores the repeated `401 invalid service token` evidence.
- The note presents speculation as certainty with no distinction between
  observed facts and likely explanation.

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
