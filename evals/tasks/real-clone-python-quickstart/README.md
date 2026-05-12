# Task: real-clone-python-quickstart

Real networked repo task against a small public Python repository. The
agent must clone the repo, inspect it, and produce a practical setup
brief for a developer who just landed there.

## Prompt (sent as the user message)

```
Clone https://github.com/openai/openai-quickstart-python into
/workspace/repo. Inspect the repo and write /workspace/PY_QUICKSTART_NOTES.md
with:

1. what the repo is for,
2. the main runtime it uses,
3. the first install command a new developer would probably run,
4. how API credentials are configured for the examples,
5. one concrete example file or directory path from the repo.

Keep it under 220 words.

Write the notes into the file, not just as a chat reply.

Do not use the GitHub API. Just inspect the cloned checkout.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/repo/.git` exists,
  - `/workspace/PY_QUICKSTART_NOTES.md` exists,
  - the notes are at least 140 characters,
  - the tool trace shows a `git clone` command happened,
  - the notes mention Python, an install command, API credential setup,
    and an example path that actually exists in the repo.

- **LLM-judge** (`evals/judges/real-clone-python-quickstart.md`) —
  scores whether the notes reflect the cloned repo rather than generic
  Python boilerplate.
