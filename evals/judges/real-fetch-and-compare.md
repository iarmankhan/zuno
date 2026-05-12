# Judge: real-fetch-and-compare

You are grading the output of an autonomous agent on the
**`real-fetch-and-compare`** task. The agent was asked to read two
public documents:

1. the AI SDK README from `vercel/ai`
2. the `openai-quickstart-node` README

It then had to write `/workspace/STACK_COMPARE.md` comparing when the AI
SDK is the better starting point versus when the OpenAI quickstart repo
is more useful for a TypeScript team.

The deterministic scorer already verified that both URLs were accessed,
the output file exists, and the required sections are present. Your job
is to score whether the comparison is grounded in both sources and gives
useful adoption guidance.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Dual-source grounding** (45 points) — The comparison reflects both
  documents, not just one.
- **Decision usefulness** (35 points) — The advice would help a real
  TypeScript team decide where to start.
- **Clarity** (20 points) — The sections are concise and non-redundant.

### Hard-fail patterns

- Generic “it depends” output that does not reflect the actual sources.
- Claims contradicted by the transcript or the accessed documents.
- Action items that are completely untethered from the source material.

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
