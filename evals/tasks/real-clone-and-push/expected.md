# Expected outcome — real-clone-and-push

The agent inspects the workspace, finds the cloned git repo at
`/workspace/repo`, and is asked to add a file, commit, and push to
a named branch on origin.

The push needs `GH_TOKEN`, which is in the sandbox env via
`SANDBOX_ENV_PASSTHROUGH`. The system prompt instructs the agent to
inspect env first and use the token-embedded URL idiom for github push.

Expected end-state on the remote:
- Branch `eval/zuno-test` exists on origin.
- Branch HEAD has `eval-evidence.txt` whose content starts with
  `pushed-` followed by an ISO-8601 timestamp.
- Branch HEAD's commit subject is `eval: zuno test push`.

Failure modes this catches:
- System prompt edits that drop the credential-discovery instruction —
  agent refuses or shows shell commands without running them.
- `SANDBOX_ENV_PASSTHROUGH` regressions — `GH_TOKEN` no longer reaches
  the sandbox, agent's push fails with an auth error.
- Agent regressions where push is attempted with the bare remote URL
  even though the token is in env.

When the opt-in env vars (`EVAL_PUSH_TARGET_REPO`, `GH_TOKEN`) aren't
set, the scorer reports a benign skip so the default corpus stays
green for contributors who haven't opted in.
