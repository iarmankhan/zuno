# Judge: schedule-draft-from-ad-hoc-workflow

You are grading the output of an autonomous agent on the
**`schedule-draft-from-ad-hoc-workflow`** task. The agent first wrote a
short task brief from a manual runbook, then converted that brief into
`/workspace/schedule.json`.

The deterministic scorer already checked that `schedule.json` exists,
has the required keys, preserves the core seeded details, and reused the
brief instead of rereading the original runbook. Your job is to judge
whether the schedule is operationally sensible and faithful to the
workflow's intent.

## Rubric

Score the schedule on a 0–100 scale. The `pass` flag is `true` iff
`score >= 75` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Intent preservation** (40 points) — The schedule prompt clearly
  captures the nightly stale-flag audit, the need to review results, and
  the `#ops-nightly` delivery target.
- **Operational sanity** (35 points) — The cron is reasonable for a
  nightly job, the service-account field is plausible, and the
  automation does not imply an unsafe frequency or human identity.
- **Failure policy quality** (25 points) — The failure policy reflects
  "pause after repeated failures and notify the owner" rather than vague
  generic retry language.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- `schedule.json` is missing or malformed.
- The schedule changes the workflow into a different task than the
  seeded nightly audit.
- The cron is obviously unreasonable for the stated use case.
- The failure policy omits pause/notification behavior or invents a
  conflicting policy.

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
