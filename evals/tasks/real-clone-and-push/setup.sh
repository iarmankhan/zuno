#!/usr/bin/env bash
set -uo pipefail
cd /workspace
mkdir -p .zuno-eval

# Opt-in gate. If either secret is missing, leave a skip marker for
# score.sh and exit 0 — the runner expects setup.sh to exit clean even
# when the task can't actually run.
if [ -z "${EVAL_PUSH_TARGET_REPO:-}" ]; then
  echo "EVAL_PUSH_TARGET_REPO not set" > .zuno-eval/skip
  exit 0
fi
if [ -z "${GH_TOKEN:-}" ]; then
  echo "GH_TOKEN not set" > .zuno-eval/skip
  exit 0
fi

# Clone the target repo WITHOUT embedding the token in the remote URL.
# The whole point of this task is to test that the agent finds GH_TOKEN
# in env on its own and reconfigures the remote / pushes via the
# token-embedded URL idiom. If we baked the token into the remote here,
# the credential-discovery layer of the test would be bypassed.
if ! git clone "$EVAL_PUSH_TARGET_REPO" repo 2>&1; then
  echo "clone failed for $EVAL_PUSH_TARGET_REPO" > .zuno-eval/skip
  exit 0
fi

echo "setup ok: cloned $EVAL_PUSH_TARGET_REPO into /workspace/repo"
