#!/usr/bin/env bash
# Idempotent: copies fixture state into /workspace inside the sandbox.
# Run by the eval runner BEFORE the agent receives the prompt.
#
# The runner uploads the contents of `repo/` to /workspace via the Sandbox
# interface; this script's job is anything else that needs to happen
# inside the working copy (npm install, git init, etc.). For the JS
# fixture we don't need npm install since the test uses node:assert.
set -euo pipefail
cd /workspace
# No-op for this task; fixture is pure ESM with stdlib-only assertions.
echo "setup ok"
