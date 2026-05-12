#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -d repo/.git ]; then
  printf '{"pass":false,"score":0.0,"notes":"repo/.git not found; clone likely failed"}\n'
  exit 0
fi

if [ ! -f REPO_BRIEF.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"REPO_BRIEF.md not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const path = require('path');
const brief = fs.readFileSync('/workspace/REPO_BRIEF.md', 'utf8');
const transcript = JSON.parse(fs.readFileSync('/workspace/.zuno-eval/transcript.json', 'utf8'));
const stripped = brief.replace(/\s+/g, ' ').trim();
const textMessages = transcript
  .flatMap((m) => (Array.isArray(m.parts) ? m.parts : []))
  .filter((p) => p.type === 'text')
  .map((p) => p.text)
  .join('\n');
const pathMatches = brief.match(/[A-Za-z0-9_./-]+\.js\b/g) ?? [];
const existing = [...new Set(pathMatches)].filter((match) => {
  const abs = match.startsWith('/workspace/') ? match : path.join('/workspace/repo', match);
  return fs.existsSync(abs);
});
const failures = [];
if (stripped.length < 160) failures.push('brief too short');
if (!/Example entrypoints/i.test(brief)) failures.push('missing Example entrypoints section');
if (existing.length < 2) failures.push('fewer than two existing .js file paths');
if (!/append/i.test(textMessages) && !/Example entrypoints/i.test(textMessages)) {
  failures.push('transcript does not show follow-up turn');
}
if (!/\b(openai|quickstart|node)\b/i.test(brief)) failures.push('brief lacks repo-specific terms');
if (failures.length > 0) {
  console.log(`fail|${failures.join('; ')}`);
} else {
  console.log(`ok|completed follow-up and listed ${existing.length} real entrypoints`);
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
