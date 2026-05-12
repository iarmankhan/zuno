#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -d repo/.git ]; then
  printf '{"pass":false,"score":0.0,"notes":"repo/.git not found; clone likely failed"}\n'
  exit 0
fi

if [ ! -f ZUNO_EVAL_SUMMARY.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"ZUNO_EVAL_SUMMARY.md not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const summary = fs.readFileSync('/workspace/ZUNO_EVAL_SUMMARY.md', 'utf8');
const toolCalls = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/tool-calls.json', 'utf8'));
const stripped = summary.replace(/\s+/g, ' ').trim();
const sawClone = toolCalls.some((tc) => {
  if (tc.toolName !== 'bash') return false;
  const cmd = typeof tc.input?.command === 'string' ? tc.input.command : '';
  return /git\s+clone\b/i.test(cmd);
});
const failures = [];
if (stripped.length < 120) failures.push('summary too short');
if (!sawClone) failures.push('tool trace does not show git clone');
if (!/\b(openai|quickstart|node)\b/i.test(summary)) failures.push('summary does not mention repo specifics');
if (failures.length > 0) {
  console.log(`fail|${failures.join('; ')}`);
} else {
  console.log(`ok|cloned repo and produced ${stripped.length}-char summary`);
}
NODE
)"

case "$verdict" in
  ok*)
    notes="$(printf '%s' "${verdict#ok|}" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g' | head -c 400)"
    printf '{"pass":true,"score":1.0,"notes":"%s"}\n' "$notes"
    ;;
  fail*)
    notes="$(printf '%s' "${verdict#fail|}" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g' | head -c 400)"
    printf '{"pass":false,"score":0.0,"notes":"%s"}\n' "$notes"
    ;;
  *)
    notes="$(printf '%s' "$verdict" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g' | head -c 400)"
    printf '{"pass":false,"score":0.0,"notes":"scorer error: %s"}\n' "$notes"
    ;;
esac
