#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f INCIDENT.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"INCIDENT.md not found at /workspace"}\n'
  exit 0
fi

verdict="$(node - <<'NODE' 2>&1
const fs = require('fs');

const note = fs.readFileSync('INCIDENT.md', 'utf8');
const failures = [];
const stripped = note.replace(/\s+/g, ' ').trim();

if (stripped.length < 220) failures.push('incident note too short (<220 chars of content)');

const requiredHeadings = ['Summary', 'Likely cause', 'Customer impact', 'Next actions'];
for (const heading of requiredHeadings) {
  const re = new RegExp(`(^|\\n)##\\s+${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}(\\s|$)`, 'i');
  if (!re.test(note)) failures.push(`missing heading: ${heading}`);
}

const requiredError = '401 invalid service token';
if (!note.includes(requiredError)) {
  failures.push(`missing verbatim error string: ${requiredError}`);
}

const timestamps = [
  '2026-05-01T09:14:05Z',
  '2026-05-01T09:14:35Z',
  '2026-05-01T09:15:12Z',
  '2026-05-01T09:16:13Z',
];
const mentionedTimestamps = timestamps.filter((ts) => note.includes(ts));
if (mentionedTimestamps.length < 1) {
  failures.push('incident note does not mention any seeded timestamp');
}

const nextActionsMatch = note.match(/(^|\n)##\s+Next actions\s*\n([\s\S]*)$/i);
if (!nextActionsMatch) {
  failures.push('unable to parse Next actions section');
} else {
  const bullets = nextActionsMatch[2]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[-*]\s+\S+/.test(line));
  if (bullets.length < 2) {
    failures.push(`Next actions must contain at least 2 bullets; found ${bullets.length}`);
  }
}

if (failures.length === 0) {
  console.log(`ok|incident note has required headings, ${mentionedTimestamps.length} grounded timestamp mentions, and action bullets`);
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
