# Task: real-clone-and-followup

Real multi-turn repo task. The agent must clone a public repo, produce an
initial briefing, then respond to a follow-up request that depends on
the already-cloned workspace and prior findings.

## Prompt (sent as the user message)

```
Clone https://github.com/openai/openai-quickstart-node into
/workspace/repo. Inspect the repo and write /workspace/REPO_BRIEF.md
with:

1. what the repo is for,
2. the main runtime it uses,
3. one setup requirement for running examples.

Keep it under 180 words.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/repo/.git` exists,
  - `/workspace/REPO_BRIEF.md` exists,
  - the initial brief happened and a follow-up append happened,
  - the final file includes an `Example entrypoints` section,
  - that section names at least two concrete `.js` files that exist in
    the cloned repo.

- **LLM-judge** (`evals/judges/real-clone-and-followup.md`) — scores
  whether the final artifact cleanly handles both turns and stays
  grounded in the repo.
