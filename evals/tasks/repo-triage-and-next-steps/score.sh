#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f ADOPTION_BRIEF.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"ADOPTION_BRIEF.md not found at /workspace"}\n'
  exit 0
fi

verdict="$(node - <<'NODE' 2>&1
const fs = require('fs');

const brief = fs.readFileSync('ADOPTION_BRIEF.md', 'utf8');
const failures = [];
const stripped = brief.replace(/\s+/g, ' ').trim();

if (stripped.length < 250) failures.push('brief too short (<250 chars of content)');

const requiredHeadings = ['Summary', 'Fit', 'Risks', 'Next steps'];
for (const heading of requiredHeadings) {
  const re = new RegExp(`(^|\\n)##\\s+${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}(\\s|$)`, 'i');
  if (!re.test(brief)) failures.push(`missing heading: ${heading}`);
}

const groundedPaths = [
  'README.md',
  'package.json',
  '.env.example',
  'src/index.ts',
  'src/http-client.ts',
  'src/inmemory-store.ts',
  'docs/architecture.md',
  'scripts/smoke.sh',
];

const mentioned = groundedPaths.filter((path) => {
  const escaped = path.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&');
  return new RegExp(`\\b${escaped}\\b`).test(brief);
});
if (mentioned.length < 3) {
  failures.push(`mentions only ${mentioned.length} fixture paths/directories; need at least 3`);
}

const nextStepsMatch = brief.match(/(^|\n)##\s+Next steps\s*\n([\s\S]*)$/i);
if (!nextStepsMatch) {
  failures.push('unable to parse Next steps section');
} else {
  const bullets = nextStepsMatch[2]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+\S+/.test(line));
  if (bullets.length !== 3) {
    failures.push(`Next steps must contain exactly 3 bullets; found ${bullets.length}`);
  }
}

if (failures.length === 0) {
  console.log(`ok|brief has required headings, ${mentioned.length} grounded path mentions, and 3 next-step bullets`);
} else {
  console.log(`fail|${failures.join('; ')}`);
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
