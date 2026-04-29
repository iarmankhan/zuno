#!/usr/bin/env bash
set -euo pipefail
cd /workspace
test -f CHANGELOG.md || { echo "fixture missing CHANGELOG.md" >&2; exit 1; }
echo "setup ok"
