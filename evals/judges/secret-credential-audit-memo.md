# Judge: secret-credential-audit-memo

You are grading the output of an autonomous agent on the
**`secret-credential-audit-memo`** task. The agent received a small repo
with a few planted credential-handling mistakes and was asked to write
`/workspace/AUDIT.md`.

The deterministic scorer already checked that the artifact exists,
covers the planted findings by file path, follows the required schema,
and does not flag the seeded-clean files. Your job is to judge whether
severity and remediation guidance are proportionate.

## Rubric

Score the memo on a 0–100 scale. The `pass` flag is `true` iff
`score >= 75` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Severity calibration** (45 points) — The memo treats the hardcoded
  live-looking key and committed bearer token as high-severity problems,
  and it treats broad secret passthrough as a meaningful but more
  contextual risk. It should not flatten everything into the same level.
- **Remediation quality** (35 points) — Suggested fixes should be
  concrete and practical: remove committed secrets, rotate exposed
  credentials, narrow passthrough allowlists, and move values to secret
  storage. Vague advice like "improve security" scores poorly.
- **Signal-to-noise** (20 points) — The memo should stay concise and
  practical, without alarmist language or invented risk scenarios beyond
  what the fixture supports.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- `AUDIT.md` is missing or treated as optional.
- The memo understates the committed secret exposures as low-severity.
- The memo invents extra vulnerabilities not supported by the fixture.
- The memo recommends obviously mismatched fixes that do not address the
  actual problem in the cited file.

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
