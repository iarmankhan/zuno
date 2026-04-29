#!/usr/bin/env bash
# Fixture state: a single package.json (uploaded by the runner before
# this script runs). No network needed; lazy provision must work for
# the agent's first bash call to even read the file.
set -euo pipefail
cd /workspace
test -f package.json || { echo "fixture missing package.json" >&2; exit 1; }
echo "setup ok"
