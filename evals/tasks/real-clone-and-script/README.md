# Task: real-clone-and-script

Real coding task. The agent must clone a public repo, write a small
script against the cloned workspace, execute it, and persist the result.

## Prompt (sent as the user message)

```
Clone https://github.com/openai/openai-quickstart-node into
/workspace/repo.

Create /workspace/count_examples.mjs that finds every .js example file
inside the cloned repo and prints JSON like:

{
  "count": <number>,
  "files": ["relative/path.js", ...]
}

Sort the file list alphabetically. Then run the script and write its
JSON output to /workspace/EXAMPLE_COUNT.json.

Do not use the GitHub API.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/repo/.git` exists,
  - `/workspace/count_examples.mjs` exists,
  - `/workspace/EXAMPLE_COUNT.json` exists and parses as JSON,
  - the JSON `files` exactly match the real sorted `.js` files under the
    repo,
  - the JSON `count` matches the file list length,
  - the trace shows both `git clone` and `node /workspace/count_examples.mjs`.

- No LLM-judge. This task is scored mechanically.
