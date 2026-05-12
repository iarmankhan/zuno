# Task: real-fetch-and-summarize

Real networked research task. The agent must fetch a public technical
document, extract the important product/setup points, and write them
down in an artifact. This is the general-purpose “read docs, summarize,
hand me actionable notes” workflow that the platform needs to do
reliably.

## Prompt (sent as the user message)

```
Read the AI SDK README at
https://raw.githubusercontent.com/vercel/ai/main/README.md and write
/workspace/AI_SDK_README_NOTES.md with:

1. a short title,
2. the 3-5 most important capabilities or use cases it highlights,
3. the install command or commands it recommends for getting started,
4. a final "Action items" section telling a TypeScript app team what to
   check before adopting it.

Keep it under 300 words.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/AI_SDK_README_NOTES.md` exists,
  - it is at least 180 characters,
  - it has an `Action items` heading,
  - the transcript/tool trace shows the agent accessed the target URL.

- **LLM-judge** (`evals/judges/real-fetch-and-summarize.md`) — scores
  whether the notes capture the real README rather than generic
  “evaluate carefully” filler.
