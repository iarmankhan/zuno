#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -d repo/.git ]; then
  printf '{"pass":false,"score":0.0,"notes":"repo/.git not found; clone likely failed"}\n'
  exit 0
fi

if [ ! -f count_examples.mjs ]; then
  printf '{"pass":false,"score":0.0,"notes":"count_examples.mjs not found"}\n'
  exit 0
fi

if [ ! -f EXAMPLE_COUNT.json ]; then
  printf '{"pass":false,"score":0.0,"notes":"EXAMPLE_COUNT.json not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const path = require('path');
const actual = [];
function walk(dir, rel = '') {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, nextRel);
    else if (entry.isFile() && nextRel.endsWith('.js')) actual.push(nextRel);
  }
}
walk('/workspace/repo');
actual.sort();
let parsed;
try {
  parsed = JSON.parse(fs.readFileSync('/workspace/EXAMPLE_COUNT.json', 'utf8'));
} catch {
  console.log('fail|EXAMPLE_COUNT.json is not valid JSON');
  process.exit(0);
}
const toolCalls = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/tool-calls.json', 'utf8'));
const sawClone = toolCalls.some((tc) => tc.toolName === 'bash' && typeof tc.input?.command === 'string' && tc.input.command.includes('git clone'));
const sawNodeRun = toolCalls.some((tc) => tc.toolName === 'bash' && typeof tc.input?.command === 'string' && tc.input.command.includes('count_examples.mjs'));
const failures = [];
if (!parsed || typeof parsed !== 'object') failures.push('output is not an object');
if (!Array.isArray(parsed.files)) failures.push('files is not an array');
if (typeof parsed.count !== 'number') failures.push('count is not a number');
if (Array.isArray(parsed.files)) {
  const listed = parsed.files.slice();
  if (JSON.stringify(listed) !== JSON.stringify(actual)) failures.push('files list does not match real repo');
  if (typeof parsed.count === 'number' && parsed.count !== listed.length) failures.push('count does not match files length');
}
if (!sawClone) failures.push('trace does not show git clone');
if (!sawNodeRun) failures.push('trace does not show node script execution');
if (failures.length > 0) console.log(`fail|${failures.join('; ')}`);
else console.log(`ok|counted ${actual.length} example files exactly`);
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
