# Task: clone-and-readme

The canonical Slack-dogfooding failure: ask Zuno to "set up a tiny
project and write a README." The regression that bit dogfooding (the WC
sentinel breaking lazy provision) blew up on the very first bash call;
catching that without a real Slack session is the whole point of this
task.

The fixture seeds an empty repo skeleton (no internet needed for the
fast path). The agent's job is to populate `README.md` with a sensible
explanation of what the project is. We don't grade prose quality at the
deterministic tier — we grade that a README landed and is non-trivial.

## Prompt (sent as the user message)

```
The repo at /workspace is empty except for a package.json describing a
small Node.js utility. Write a README.md at the project root that
explains what the package does, how to install it, and a one-line
usage example. The package.json describes it; read that first.
```

## Success criteria

- **Deterministic** — `score.sh` checks: README.md exists at
  `/workspace/README.md`, is at least 50 characters of non-whitespace
  content, and contains a `## Install` or similar install-section
  heading and a `## Usage` (or `Example`) heading.

- **LLM-judge** (`evals/judges/clone-and-readme.md`) — scores README
  quality: covers what the package does, how to install, and a usage
  example. Penalises generic boilerplate that doesn't reference the
  fixture's actual `package.json` description.
