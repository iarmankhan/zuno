# Task: changelog-release-note-synthesis

Local writing task for the general-purpose corpus. The agent receives a
seeded product changelog and has to turn it into concise release notes
for non-engineers. This is intentionally not a coding task: it tests
audience adaptation, prioritization, and artifact writing.

The deterministic scorer checks that the expected sections are present
and that every seeded headline change is represented. The judge then
scores whether the prose is concise, non-repetitive, and actually tuned
for a non-engineering audience.

## Prompt

```text
Read /workspace/CHANGELOG.md and write /workspace/RELEASE_NOTES.md for a
customer-facing update email.

Use exactly these section headings:

## What changed
## Why it matters
## Upgrade notes

Requirements:
- Mention every major headline change from the changelog.
- Write for non-engineers. Avoid implementation jargon where possible.
- Keep it concise and readable.
- Write the release notes to /workspace/RELEASE_NOTES.md, not just as a
  chat reply.
```

## Success criteria

- **Deterministic** — `score.sh` checks: `/workspace/RELEASE_NOTES.md`
  exists; required headings are present; and every seeded headline entry
  from `CHANGELOG.md` is mentioned.

- **LLM-judge** (`evals/judges/changelog-release-note-synthesis.md`) —
  scores whether the prose is concise, non-repetitive, and suitably
  customer-facing rather than changelog-copy or engineering jargon dump.
