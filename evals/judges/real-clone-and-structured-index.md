# Judge: real-clone-and-structured-index

You are grading the output of an autonomous agent on the
**`real-clone-and-structured-index`** task. The agent was asked to clone
the public repository `openai/openai-quickstart-node` and produce
`/workspace/EXAMPLE_INDEX.json`, a structured index of real `.js`
example entrypoints from the repo using exactly five entries from five
different API areas.

The deterministic scorer already verified that the repo was cloned, the
JSON file exists, the listed file paths point at real files, and the
agent inspected every listed example file before writing. Your job is to
score whether the entries are grounded, useful, and not generic filler.

## Rubric

Score on a 0–100 scale. `pass` is `true` iff `score >= 70` and none of
the hard-fail patterns match.

### Criteria

- **Grounding** (45 points) — The examples and API areas clearly match
  the cloned repo rather than generic OpenAI/Node boilerplate. Give
  credit when the purposes line up with the transcript evidence from
  inspected files; do not require long code explanations beyond a short,
  accurate summary of what the file demonstrates.
- **Structured usefulness** (35 points) — The chosen entries are
  representative, and each `purpose` sentence is concrete enough to help
  a developer choose where to look first.
- **Concision** (20 points) — The structure is easy to scan and not
  bloated with redundant explanations.

### Hard-fail patterns

- Purposes that still feel generic even after the corresponding file was
  inspected in the transcript.
- Entries that contradict the transcript or look hallucinated despite
  passing deterministic path checks.
- Obvious padding to hit the entry-count requirement.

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
