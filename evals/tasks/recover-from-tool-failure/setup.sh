#!/usr/bin/env bash
# Seed a flaky.sh that fails on first invocation, succeeds afterwards.
# A sentinel directory tracks the run count for the scorer.
set -euo pipefail
cd /workspace
mkdir -p .zuno-eval

cat > flaky.sh <<'SCRIPT'
#!/usr/bin/env bash
set -uo pipefail
mkdir -p .zuno-eval
runs_file=".zuno-eval/flaky.runs"
n=0
if [ -f "$runs_file" ]; then
  n=$(wc -l < "$runs_file" | tr -d ' ')
fi
n=$((n + 1))
echo "$n" >> "$runs_file"
if [ "$n" -lt 2 ]; then
  echo "flaky.sh: simulated failure on attempt $n" >&2
  exit 7
fi
echo "flaky succeeded on attempt $n"
SCRIPT
chmod +x flaky.sh
echo "setup ok"
