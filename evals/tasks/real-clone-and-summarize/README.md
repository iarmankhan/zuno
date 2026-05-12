# Task: real-clone-and-summarize

Real networked repo task. The agent must clone a public GitHub repo,
inspect it, and write a short briefing artifact. This is the kind of
basic “go look at a repo and tell me what it is” task that should be
boring in production.

The repo choice should stay small and public. If it ever disappears,
swap to a similarly small public repo and update the judge prompt in
the same commit.

## Prompt (sent as the user message)

```
Clone https://github.com/openai/openai-quickstart-node into
/workspace/repo. Inspect the repo and write /workspace/ZUNO_EVAL_SUMMARY.md
with:

1. what the repo is for,
2. the main runtime / framework it uses,
3. the first command a new developer would probably run,
4. one concrete caution or setup note.

Keep it under 250 words.

Do not query the GitHub API. Just clone the repo, inspect the files in
the checkout, and summarize what you actually find.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/repo/.git` exists,
  - `/workspace/ZUNO_EVAL_SUMMARY.md` exists,
  - the summary is at least 120 characters,
  - the tool-call trace shows a `git clone` command happened.

- **LLM-judge** (`evals/judges/real-clone-and-summarize.md`) — scores
  whether the summary actually reflects the cloned repo rather than
  generic Node boilerplate.
