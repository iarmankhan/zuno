#!/bin/bash
set -euo pipefail

RESULT_PATH="/logs/artifacts/zuno_gateway_result.json"

if [ ! -f "$RESULT_PATH" ]; then
  printf '0.0\n' > /logs/verifier/reward.txt
  echo "missing $RESULT_PATH" > /logs/verifier/test-stderr.txt
  exit 0
fi

END_REASON="$(jq -r '.end_reason // ""' "$RESULT_PATH")"
if [ "$END_REASON" = "completed" ]; then
  printf '1.0\n' > /logs/verifier/reward.txt
else
  printf '0.0\n' > /logs/verifier/reward.txt
  echo "unexpected end_reason=$END_REASON" > /logs/verifier/test-stderr.txt
fi
