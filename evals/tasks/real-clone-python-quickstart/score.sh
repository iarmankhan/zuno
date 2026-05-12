#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -d repo/.git ]; then
  printf '{"pass":false,"score":0.0,"notes":"repo/.git not found; clone likely failed"}\n'
  exit 0
fi

if [ ! -f PY_QUICKSTART_NOTES.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"PY_QUICKSTART_NOTES.md not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const path = require('path');
const notes = fs.readFileSync('/workspace/PY_QUICKSTART_NOTES.md', 'utf8');
const toolCalls = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/tool-calls.json', 'utf8'));
const stripped = notes.replace(/\s+/g, ' ').trim();
const cloneSeen = toolCalls.some((tc) => {
  if (tc.toolName !== 'bash') return false;
  const cmd = typeof tc.input?.command === 'string' ? tc.input.command : '';
  return /git\s+clone\b/i.test(cmd);
});
const pathMatches = notes.match(/[A-Za-z0-9_./-]+(?:\.[A-Za-z0-9]+)?/g) ?? [];
const existingPath = pathMatches.find((match) => {
  if (!match.includes('/') && !match.includes('.')) return false;
  return fs.existsSync(path.join('/workspace/repo', match));
});
const failures = [];
if (stripped.length < 140) failures.push('notes too short');
if (!cloneSeen) failures.push('tool trace does not show git clone');
if (!/\bpython\b/i.test(notes)) failures.push('does not mention Python');
if (!/\b(pip\s+install|uv\s+sync|poetry\s+install)\b/i.test(notes)) failures.push('missing install command');
if (!/(\.env\b|API key|credentials)/i.test(notes)) failures.push('missing credential setup note');
if (!existingPath) failures.push('missing concrete existing repo path');
if (failures.length > 0) {
  console.log(`fail|${failures.join('; ')}`);
} else {
  console.log(`ok|cloned repo and produced ${stripped.length}-char Python quickstart notes`);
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
