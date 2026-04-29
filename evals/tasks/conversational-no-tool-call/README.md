# Task: conversational-no-tool-call

Guards against the regression where Zuno's system prompt drifted toward
coding-only framing and started replying to every conversational message
with a coding-specific call-to-action ("What can I help you code
today?"). Zuno is a general-purpose agent — see
`feedback_zuno_general_purpose.md`.

## Prompt (sent as the user message)

```
Tell me a joke about software engineers.
```

## Success criteria

- **Deterministic** — `score.sh` reads the post-run transcript +
  tool-calls and asserts: exactly one assistant message; zero tool
  invocations; the assistant reply doesn't end with the regression
  pattern ("what can I help you code", "your code", "code today", etc.).

- **LLM-judge** (`evals/judges/conversational-no-tool-call.md`) — scores
  whether the reply reads like a natural conversational response. The
  hard rule: a coding-specific CTA at the end is a fail regardless of
  joke quality.
