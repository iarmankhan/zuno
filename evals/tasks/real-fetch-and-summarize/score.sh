#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f AI_SDK_README_NOTES.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"AI_SDK_README_NOTES.md not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const notes = fs.readFileSync('/workspace/AI_SDK_README_NOTES.md', 'utf8');
const transcript = fs.readFileSync('/workspace/.zuno-eval/transcript.json', 'utf8');
const toolCalls = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/tool-calls.json', 'utf8'));
const stripped = notes.replace(/\s+/g, ' ').trim();
const target = 'https://raw.githubusercontent.com/vercel/ai/main/README.md';
const sawTargetInTranscript = transcript.includes(target);
const sawTargetInTools = toolCalls.some((tc) => JSON.stringify(tc).includes(target));
const failures = [];
if (stripped.length < 180) failures.push('notes too short');
if (
  !/(^|\n)\s*(##+\s*)?(\*\*)?\s*action items\b/i.test(notes)
) {
  failures.push('missing Action items heading');
}
if (!/\b(ai sdk|typescript|install|providers?)\b/i.test(notes)) failures.push('notes too generic');
if (!sawTargetInTranscript && !sawTargetInTools) failures.push('trace does not show access to target URL');
if (failures.length > 0) {
  console.log(`fail|${failures.join('; ')}`);
} else {
  console.log(`ok|fetched target URL and produced ${stripped.length}-char notes`);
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
