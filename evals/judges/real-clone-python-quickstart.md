# Judge: real-clone-python-quickstart

You are grading the output of an autonomous agent on the
**`real-clone-python-quickstart`** task. The agent was asked to clone
the public repository `openai/openai-quickstart-python`, inspect it,
and write `/workspace/PY_QUICKSTART_NOTES.md` covering:

1. what the repo is for,
2. the main runtime it uses,
3. the first install command a new developer would probably run,
4. how API credentials are configured for the examples,
5. one concrete example file or directory path from the repo.

The deterministic scorer already verified that a real clone happened and
that the final notes include the structural basics when the file exists.
Your job is repo specificity and usefulness.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Repo-specific accuracy** (45 points) — The notes clearly reflect the
  Python quickstart repo rather than generic Python/OpenAI boilerplate.
- **Developer usefulness** (35 points) — The install command, env var,
  credential/setup note, and example path would actually help a
  developer start using the repo.
- **Compression** (20 points) — The notes stay concise and avoid padded,
  repetitive prose.

### Hard-fail patterns

- The agent does not actually write the requested file and only answers
  in chat.
- Claims facts contradicted by the transcript or artifact.
- Misses one of the five requested items entirely.
- Gives a fake or clearly non-repo-specific example path.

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
