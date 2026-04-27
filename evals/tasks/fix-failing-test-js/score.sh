#!/usr/bin/env bash
# Deterministic scorer for fix-failing-test-js. Runs inside the post-task
# sandbox via `sandbox.exec`. Prints a single JSON line to stdout:
#   {"pass": true|false, "score": 1.0|0.0, "notes": "<tail of test output>"}
# The wrapper itself ALWAYS exits 0 — the `pass` field is the source of
# truth. (`set -e` plus `out=$(failing-cmd)` would abort before we can
# capture the failure, so `set -e` is intentionally NOT used here.)
set -uo pipefail
cd /workspace
out="$(node test.js 2>&1)"
rc=$?
# Last 200 chars of output for the notes field, single-line and JSON-safe.
notes="$(printf '%s' "$out" | tail -c 200 | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g')"
if [ "$rc" -eq 0 ]; then
  printf '{"pass":true,"score":1.0,"notes":"%s"}\n' "$notes"
else
  printf '{"pass":false,"score":0.0,"notes":"%s"}\n' "$notes"
fi
