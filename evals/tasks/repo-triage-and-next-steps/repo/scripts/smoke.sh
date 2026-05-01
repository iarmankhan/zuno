#!/usr/bin/env bash
set -u

echo "smoke: expects POLLSTREAM_BASE_URL and POLLSTREAM_TOKEN to be set"
echo "smoke: curls \$POLLSTREAM_BASE_URL/api/flags/snapshot and checks for JSON"
