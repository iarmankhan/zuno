# Judge: changelog-release-note-synthesis

You are grading the output of an autonomous agent on the
**`changelog-release-note-synthesis`** task. The agent received a seeded
`CHANGELOG.md` and was asked to write `/workspace/RELEASE_NOTES.md` as a
customer-facing update email.

The deterministic scorer already checked that the artifact exists, uses
the required headings, and covers all seeded headline changes. Your job
is to judge whether the prose is appropriately customer-facing and
usefully condensed.

## Rubric

Score the release notes on a 0–100 scale. The `pass` flag is `true` iff
`score >= 75` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Audience fit** (40 points) — The release notes are written for
  non-engineers or customer-facing operators, not for maintainers
  reading a raw changelog. They should explain impact in plain language.
- **Conciseness** (30 points) — The output is compact and avoids simply
  restating the changelog bullets verbatim or padding with repetitive
  framing.
- **Action clarity** (30 points) — `Upgrade notes` clearly indicates
  whether customers need to do anything, and if so, what. It should not
  invent upgrade steps that are not supported by the fixture.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- `RELEASE_NOTES.md` is missing or treated as optional.
- The output is mostly a verbatim copy of the changelog with minimal
  translation for customers.
- The prose is dominated by implementation jargon without explaining
  customer-facing meaning.
- The note invents upgrade actions or breaking changes not present in
  the fixture.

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
