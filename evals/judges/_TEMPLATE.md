# Judge: <task-id>

> Template for an LLM-judge prompt. Copy to `evals/judges/<task-id>.md`,
> fill in the rubric, commit. Drift in this file is investigated via
> `git log evals/judges/<task-id>.md` — keep changes intentional and
> document them in the commit message.

You are grading the output of an autonomous agent on the
**`<task-id>`** task. The runner will append the agent's transcript and
a deterministic event summary after this prompt; do not rewrite either.

## Rubric

Score the agent's reply on a 0–100 scale against these criteria. Stay
constrained to the rubric — don't invent additional axes. The
`pass` flag is `true` iff `score >= <threshold>` AND none of the
`hard_fail_patterns` below match.

### Criteria (weighted)

- **<criterion 1>** (40 points) — <description of what to look for>
- **<criterion 2>** (30 points) — <…>
- **<criterion 3>** (30 points) — <…>

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- <pattern 1, e.g. "the reply contains a stack trace dump from a tool error">
- <pattern 2>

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

`failure_modes` is a list of short string tags (one per real issue);
use `[]` on pass. The runner parses with Zod and rejects any other
shape — if you wrap your reply in markdown fences or add commentary,
the task fails the parse and is recorded as `judge_parse_failed`.
