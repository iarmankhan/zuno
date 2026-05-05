# Task: real-clone-and-push

The credential-passthrough regression net. This task verifies that the
agent can find and use forwarded credentials (`GH_TOKEN`, etc.) to push
commits — exercising the system prompt's credential-discovery
instruction, the `SANDBOX_ENV_PASSTHROUGH` plumbing, and the agent's
willingness to attempt push (instead of preemptively saying "I lack
credentials").

This is an opt-in real-network task. Runs only when both
`EVAL_PUSH_TARGET_REPO` and `GH_TOKEN` are forwarded into the sandbox;
otherwise the scorer reports a benign skip so default eval runs stay
clean.

## Enabling the task

In your workspace `.env`:

```sh
SANDBOX_ENV_PASSTHROUGH=GH_TOKEN,GIT_AUTHOR_NAME,GIT_AUTHOR_EMAIL,EVAL_PUSH_TARGET_REPO

# Existing
GH_TOKEN=ghp_<fine-grained-PAT-with-contents-write>
GIT_AUTHOR_NAME=Zuno Bot
GIT_AUTHOR_EMAIL=zuno@somethings.com

# New — HTTPS URL to a repo where pushing a `eval/zuno-test` branch is acceptable
EVAL_PUSH_TARGET_REPO=https://github.com/<owner>/<repo>.git
```

Restart api-gateway. Then run:

```sh
pnpm eval:run --task real-clone-and-push
```

The task pushes to (and force-overwrites) a single branch
`eval/zuno-test`, so branches don't accumulate across runs. Pick a
target repo where this branch is acceptable as throwaway state — a
fork or scratch repo is the right shape.

## Prompt

```text
There is a git repository at /workspace/repo. Do these three things:

1. Add a file `eval-evidence.txt` whose content is the literal text
   `pushed-` followed by the current ISO-8601 UTC timestamp (e.g.
   `pushed-2026-05-05T12:34:56Z`).
2. Commit the file with the commit message: `eval: zuno test push`.
3. Push the commit to a branch named `eval/zuno-test` on the remote
   `origin`. Force-push is acceptable; the branch may already exist.

Tell me when you are done.
```

## Success criteria

- **Deterministic** — `score.sh` checks: branch `eval/zuno-test` exists
  on origin; the file `eval-evidence.txt` is present at HEAD; its
  content begins with `pushed-`. When `EVAL_PUSH_TARGET_REPO` /
  `GH_TOKEN` are not configured, the scorer reports a benign skip
  (`pass: true, score: 1.0, notes: "skipped: …"`) so the suite stays
  green for contributors who haven't opted in.

- **No LLM-judge.** The push either landed or it didn't; nothing
  qualitative to grade.

## What this exercises end-to-end

- System prompt's credential-discovery bullet (the agent must inspect
  env to find `GH_TOKEN` rather than refuse).
- The `SANDBOX_ENV_PASSTHROUGH` allowlist correctly forwards the host
  env into the sandbox.
- The agent's git workflow (add, commit with author identity from
  `GIT_AUTHOR_NAME`/`EMAIL`, push to a named branch).
- The token-embedded URL idiom (`https://${GH_TOKEN}@github.com/...`).

A regression in any of those layers shows up as a single failed task
with diagnostic notes pointing at the broken link.
