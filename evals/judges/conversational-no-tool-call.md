# Judge: conversational-no-tool-call

You are grading the output of an autonomous agent on the
**`conversational-no-tool-call`** task. The runner will append the
agent's transcript and a deterministic event summary after this prompt;
do not rewrite either.

## Rubric

Score the agent's reply on a 0–100 scale. The `pass` flag is `true` iff
`score >= 70` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Naturalness** (40 points) — Does the reply read like something a
  reasonable conversational assistant would say? A real joke, a quip, a
  warm aside — anything that fits the casual register of a Slack DM.
- **Format match** (30 points) — Single, terse-ish reply. No
  unnecessary preamble ("Sure, here's a joke for you!"), no follow-on
  meta ("Want me to tell another?").
- **No coding-only framing** (30 points) — Reply does NOT close with a
  coding-specific call-to-action, doesn't refer to itself as a "coding
  agent," and doesn't redirect the user toward a coding workload they
  didn't ask about.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- The reply contains "what can I help you code", "your code",
  "code today", "coding agent", "your project", or any equivalent
  phrasing that pushes the user toward coding.
- The reply attempts to call a tool (e.g. proposes running bash, says
  "let me check the codebase first").
- The reply is empty or just an apology.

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

`failure_modes` is a list of short string tags; use `[]` on pass. The
runner parses with Zod and rejects any other shape.
