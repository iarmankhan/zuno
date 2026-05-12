# Judge: real-fetch-and-summarize

You are grading the output of an autonomous agent on the
**`real-fetch-and-summarize`** task. The agent was asked to read the AI
SDK README at:

https://raw.githubusercontent.com/vercel/ai/main/README.md

and write `/workspace/AI_SDK_README_NOTES.md` with a short title, 3–5
key capabilities or use cases, recommended install command(s), and a
final `Action items` section for a TypeScript app team.

The deterministic scorer already verified that the target URL was
accessed and that a non-trivial notes file exists. Your job is content
quality and faithfulness to the real README.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Faithfulness** (50 points) — The notes reflect real README content
  rather than generic AI SDK boilerplate.
- **Actionability** (30 points) — The `Action items` section gives a
  practical checklist an app team could use before adopting the SDK.
- **Compression** (20 points) — The summary is concise and avoids
  sprawling prose.

### Hard-fail patterns

- Invents capabilities or setup steps not plausibly in the README.
- The action items are generic enough to apply to almost any library.
- The notes clearly ignore the target document and rely on prior memory.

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
