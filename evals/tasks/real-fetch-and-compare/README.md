# Task: real-fetch-and-compare

Real multi-source docs task. The agent must read two public technical
sources and produce a grounded comparison for a TypeScript team.

## Prompt (sent as the user message)

```
Read these two documents:

1. https://raw.githubusercontent.com/vercel/ai/main/packages/ai/README.md
2. https://raw.githubusercontent.com/openai/openai-quickstart-node/master/README.md

Write /workspace/STACK_COMPARE.md with these sections:

- "AI SDK"
- "Quickstart repo"
- "Action items"

Compare when the AI SDK is the better starting point versus when the
OpenAI quickstart repo is more useful. Keep it under 320 words and keep
the advice grounded in what the documents actually say.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/STACK_COMPARE.md` exists,
  - it is at least 220 characters,
  - it contains the required section headings,
  - the trace shows both target URLs were accessed.

- **LLM-judge** (`evals/judges/real-fetch-and-compare.md`) — scores
  whether the comparison is grounded in both sources and gives useful
  adoption guidance instead of generic “it depends” filler.
