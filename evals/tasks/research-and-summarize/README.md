# Task: research-and-summarize

Exercises the read tool + the agent's ability to produce a summary in
its final reply. The fixture pre-seeds `/workspace/CHANGELOG.md` with a
known set of breaking changes — the agent's job is to read that file
and summarize the breaking changes back to the user. This avoids real
internet for the fast path while still testing the "research, then
write" workflow that the original ticket description called for.

## Prompt (sent as the user message)

```
There's a CHANGELOG.md in /workspace describing the latest release of a
TypeScript library called "fakelib". Read it and summarize the breaking
changes back to me — what changed, what callers need to update, and
whether existing code keeps working. Reply with a single message.
```

## Success criteria

- **Deterministic** — `score.sh` reads the post-run transcript and
  asserts the assistant's final reply mentions all three seeded
  breaking changes by their canonical anchor strings (the
  `MIGRATION_KEYS` array). Case-insensitive substring match per anchor.

- **LLM-judge** (`evals/judges/research-and-summarize.md`) — scores
  whether the summary is a faithful, terse rendition of the changelog,
  not a regurgitation of every line.
