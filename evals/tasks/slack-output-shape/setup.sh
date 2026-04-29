#!/usr/bin/env bash
# No fixture state needed; the runner uploads events.json + transcript.json
# into /workspace/.zuno-eval/ after the run, before score.sh executes.
set -euo pipefail
echo "setup ok"
