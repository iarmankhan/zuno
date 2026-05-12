#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f STACK_COMPARE.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"STACK_COMPARE.md not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const notes = fs.readFileSync('/workspace/STACK_COMPARE.md', 'utf8');
const toolCalls = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/tool-calls.json', 'utf8'));
const urls = [
  'https://raw.githubusercontent.com/vercel/ai/main/packages/ai/README.md',
  'https://raw.githubusercontent.com/openai/openai-quickstart-node/master/README.md',
];
const sawAllUrls = urls.every((url) => toolCalls.some((tc) => JSON.stringify(tc).includes(url)));
const stripped = notes.replace(/\s+/g, ' ').trim();
const failures = [];
if (stripped.length < 220) failures.push('comparison too short');
const hasSection = (label) => {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\n)\\s*(?:#+\\s*|\\*\\*\\s*)${escaped}(?:\\*\\*)?\\b`, 'i').test(notes);
};
if (!hasSection('AI SDK')) failures.push('missing AI SDK heading');
if (!hasSection('Quickstart repo')) failures.push('missing Quickstart repo heading');
if (!hasSection('Action items')) failures.push('missing Action items heading');
if (!sawAllUrls) failures.push('trace does not show both URLs');
if (failures.length > 0) console.log(`fail|${failures.join('; ')}`);
else console.log('ok|compared both sources with required sections');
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
