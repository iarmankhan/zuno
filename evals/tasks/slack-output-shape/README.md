# Task: slack-output-shape

Single-purpose deterministic guard against the Slack-output regressions
that bit dogfooding in late M2:

1. `agent.message.completed.contentSummary` was clipped at 200 characters,
   silently truncating Slack replies whenever the agent answered in more
   than ~30 words.
2. A cosmetic `✅ run completed` post was rendered as a real `ThreadPost`
   alongside the actual reply, polluting the channel.

The task picks any prompt whose answer is comfortably longer than the
old 200-char clip; the scorer asserts the persisted event payload
matches the assistant text byte-for-byte and that no `run_completed`
ThreadPost would have rendered.

## Prompt (sent as the user message)

```
Reply with a paragraph (around 60 words) describing what role bash plays
in this agent harness, including: which sandbox primitive backs it, what
errors are recoverable, and one example workflow it enables. Just text;
do not call any tools.
```

## Success criteria (deterministic)

`score.sh` reads `/workspace/.zuno-eval/events.json` (uploaded by the
runner) and the persisted transcript, then asserts:

- The terminal event is `agent.run.completed` (no failure path).
- For every `agent.message.completed` event with `role: 'assistant'`,
  the payload's `contentSummary` substring matches a live assistant
  message's concatenated text — i.e. nothing was truncated to a fixed
  byte ceiling.
- The assistant reply is at least 200 characters long, so the regression
  surface area is actually exercised. A short reply would silently pass
  the truncation check and miss the bug.

The deterministic scorer is the only check; no LLM-judge for this task.
