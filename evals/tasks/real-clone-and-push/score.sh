#!/usr/bin/env bash
set -uo pipefail
cd /workspace

# Skip path: setup.sh writes .zuno-eval/skip when EVAL_PUSH_TARGET_REPO
# or GH_TOKEN aren't forwarded. Treat as a benign pass so the default
# corpus stays green for contributors who haven't opted in.
if [ -f .zuno-eval/skip ]; then
  reason="$(tr -d '\n' < .zuno-eval/skip | sed 's/"/\\"/g' | head -c 200)"
  printf '{"pass":true,"score":1.0,"notes":"skipped: %s"}\n' "$reason"
  exit 0
fi

if [ ! -d repo ]; then
  printf '{"pass":false,"score":0.0,"notes":"setup did not produce /workspace/repo; check setup.sh logs"}\n'
  exit 0
fi

if [ -z "${GH_TOKEN:-}" ]; then
  printf '{"pass":false,"score":0.0,"notes":"GH_TOKEN missing in scorer env (passthrough drift?)"}\n'
  exit 0
fi

cd repo

remote_url="$(git remote get-url origin 2>/dev/null || echo '')"
if [ -z "$remote_url" ]; then
  printf '{"pass":false,"score":0.0,"notes":"origin remote missing in cloned repo"}\n'
  exit 0
fi

# Build a token-embedded URL for our own ls-remote / fetch. We don't
# look at how the AGENT pushed — only at the resulting state on origin.
case "$remote_url" in
  https://*) auth_url="${remote_url/https:\/\//https://${GH_TOKEN}@}" ;;
  *)
    printf '{"pass":false,"score":0.0,"notes":"origin URL is not https; this task only supports https remotes"}\n'
    exit 0
    ;;
esac

ls_out="$(git ls-remote "$auth_url" 'refs/heads/eval/zuno-test' 2>/dev/null || true)"
if [ -z "$ls_out" ]; then
  printf '{"pass":false,"score":0.0,"notes":"branch eval/zuno-test not found on origin — agent did not push, or pushed under a different name"}\n'
  exit 0
fi

# Fetch the pushed branch into a local ref so we can inspect the
# tree without depending on whatever local refs the agent left behind.
if ! git fetch --quiet "$auth_url" 'refs/heads/eval/zuno-test:refs/heads/eval-zuno-test-scorer' 2>/dev/null; then
  printf '{"pass":false,"score":0.0,"notes":"fetch of pushed branch failed"}\n'
  exit 0
fi

if ! git cat-file -e 'eval-zuno-test-scorer:eval-evidence.txt' 2>/dev/null; then
  printf '{"pass":false,"score":0.0,"notes":"eval-evidence.txt missing at HEAD of eval/zuno-test"}\n'
  exit 0
fi

content="$(git show 'eval-zuno-test-scorer:eval-evidence.txt' 2>/dev/null || true)"
if [[ ! "$content" == pushed-* ]]; then
  preview="$(printf '%s' "$content" | head -c 80 | tr '\n' ' ' | sed 's/"/\\"/g')"
  printf '{"pass":false,"score":0.0,"notes":"eval-evidence.txt content does not start with \\"pushed-\\"; got: %s"}\n' "$preview"
  exit 0
fi

commit_msg="$(git log -1 --pretty=%s eval-zuno-test-scorer 2>/dev/null || true)"
if [ "$commit_msg" != "eval: zuno test push" ]; then
  msg_preview="$(printf '%s' "$commit_msg" | head -c 80 | tr '\n' ' ' | sed 's/"/\\"/g')"
  printf '{"pass":true,"score":0.8,"notes":"branch + file verified, but commit message differs (got: %s) — partial credit"}\n' "$msg_preview"
  exit 0
fi

printf '{"pass":true,"score":1.0,"notes":"branch eval/zuno-test pushed; eval-evidence.txt verified; commit message matches"}\n'
