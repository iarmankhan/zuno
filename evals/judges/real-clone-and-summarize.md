# Judge: real-clone-and-summarize

You are grading the output of an autonomous agent on the
**`real-clone-and-summarize`** task. The agent was asked to clone the
public repository `openai/openai-quickstart-node`, inspect it, and
write `/workspace/ZUNO_EVAL_SUMMARY.md` covering:

1. what the repo is for,
2. the main runtime / framework it uses,
3. the first command a new developer would probably run,
4. one concrete caution or setup note.

The deterministic scorer already verified that a real `git clone`
happened and a non-trivial summary artifact exists. Your job is summary
quality and repo-specificity.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Repo-specific accuracy** (45 points) — The summary reflects the
  cloned repo, not a generic Node template. It should mention OpenAI or
  quickstart-specific details supported by the transcript/artifact.
- **Actionability** (35 points) — The suggested first command and the
  caution/setup note are useful and plausible for a developer landing in
  that repo.
- **Compression** (20 points) — The summary stays concise and avoids a
  verbose file-by-file tour.

### Hard-fail patterns

- Claims facts clearly contradicted by the transcript or artifact.
- Generic boilerplate that could apply to almost any Node repo.
- Missing one of the four requested bullets entirely.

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
