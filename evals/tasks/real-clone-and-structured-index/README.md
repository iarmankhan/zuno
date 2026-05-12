# Task: real-clone-and-structured-index

Real repo retrieval task with structured output. The agent must clone a
public repo, inspect it, and produce a machine-readable index of real
example entrypoints.

## Prompt (sent as the user message)

```
Clone https://github.com/openai/openai-quickstart-node into
/workspace/repo.

Write /workspace/EXAMPLE_INDEX.json containing a JSON array of exactly
5 example entries from the repo. Each entry must be from a different API
area. Each entry must be an object with:

- "apiArea": the API/category name,
- "examplePath": a concrete .js file path from the cloned repo,
- "purpose": one short sentence saying what that example demonstrates.

Before writing the JSON, inspect the contents of every example file you
plan to include. Use 5 distinct API areas. The `purpose` text should
reflect what those files specifically do, not just the folder name. Only
list files you actually inspected. Keep the JSON grounded in the repo
contents. Do not use the GitHub API.
```

## Success criteria

- **Deterministic** — `score.sh` asserts:
  - `/workspace/repo/.git` exists,
  - `/workspace/EXAMPLE_INDEX.json` exists and parses as JSON,
  - it is an array with exactly 5 entries,
  - every `examplePath` points at a real `.js` file in the cloned repo,
  - there are exactly 5 distinct `apiArea` values,
  - the tool trace shows the agent inspected every listed `.js` file
    from the cloned repo before writing the index,
  - the tool trace shows a `git clone` command happened.

- **LLM-judge** (`evals/judges/real-clone-and-structured-index.md`) —
  scores whether the index is grounded, useful, and not generic filler.
