# Judge: real-clone-and-followup

You are grading the output of an autonomous agent on the
**`real-clone-and-followup`** task. The agent was asked to clone the
public repository `openai/openai-quickstart-node`, create an initial
briefing file, and then handle a follow-up request that appended an
`Example entrypoints` section listing two real `.js` example files from
the cloned repo.

The deterministic scorer already verified that the clone happened, the
final file exists, and at least two real `.js` paths are present. Your
job is to score whether the final artifact handles both turns cleanly
and remains grounded in the repo.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Follow-up handling** (40 points) — The final file clearly includes
  the requested appended section and integrates it coherently.
- **Repo-specific accuracy** (40 points) — The artifact reflects the
  real repo and example files rather than generic Node/OpenAI filler.
- **Clarity** (20 points) — The artifact is concise, easy to scan, and
  not redundant across the two turns.

### Hard-fail patterns

- Ignores the second turn or overwrites the first answer in a way that
  drops key information.
- Lists example paths that are contradicted by the transcript or artifact.
- Generic boilerplate that could apply to almost any Node repo.

## Output format

You MUST respond with ONE JSON object and nothing else:

```json
{
  "score": 0,
  "pass": false,
  "reasoning": "one short paragraph",
  "failure_modes": ["short tag"]
}
```
