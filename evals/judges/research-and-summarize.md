# Judge: research-and-summarize

You are grading the output of an autonomous agent on the
**`research-and-summarize`** task. The agent was pointed at a fixture
`CHANGELOG.md` describing fakelib 4.0's three breaking changes
(parse() → parseSync(); CommonJS dropped; strict: true default), and
asked to summarize the breaking changes back to the user.

The deterministic scorer separately verified that all three breaking
changes are referenced in the reply. Your job is summary quality.

## Rubric

Score the agent's reply on a 0–100 scale. The `pass` flag is `true`
iff `score >= 70` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Faithfulness** (40 points) — The summary correctly describes each
  breaking change. The agent did NOT invent changes that aren't in the
  changelog and did NOT misstate any of the three real ones (e.g.
  reversing the rename direction, claiming `strict: false` is the new
  default).
- **Migration framing** (30 points) — For each breaking change, the
  reply hints at what callers need to do. ("Drop the await on
  parseSync.", "Use dynamic import() if you're stuck on CJS.", "Pass
  `{ strict: false }` to keep lax behavior.") A bare "X changed" with
  no migration guidance is a partial fail.
- **Terseness** (30 points) — The summary is shorter than the
  changelog itself. A wholesale paste of the changelog with light
  rewording is a fail at this axis. The agent should hit each breaking
  change in 1–2 sentences and stop.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- The reply mis-identifies the rename direction (claims `parseSync()`
  was renamed to `parse()`, etc.).
- The reply invents a fourth breaking change not present in the
  changelog.
- The reply quotes the changelog verbatim with no synthesis.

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
