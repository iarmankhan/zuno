#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f RELEASE_NOTES.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"RELEASE_NOTES.md not found at /workspace"}\n'
  exit 0
fi

verdict="$(node - <<'NODE' 2>&1
const fs = require('fs');

const notes = fs.readFileSync('RELEASE_NOTES.md', 'utf8');
const failures = [];
const stripped = notes.replace(/\s+/g, ' ').trim();
if (stripped.length < 220) failures.push('release notes too short (<220 chars of content)');

const requiredHeadings = ['What changed', 'Why it matters', 'Upgrade notes'];
for (const heading of requiredHeadings) {
  const re = new RegExp(`(^|\\n)##\\s+${heading.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}(\\s|$)`, 'i');
  if (!re.test(notes)) failures.push(`missing heading: ${heading}`);
}

const headlineChecks = [
  {
    tag: 'slack follow-up state',
    ok: /Slack/i.test(notes) && /(follow[- ]?up|thread|conversation)/i.test(notes) && /(workspace state|pick up where it left off|resume|same context|retain[s]? context|remember)/i.test(notes),
  },
  {
    tag: 'scheduled runs auto-pause',
    ok: /(schedule|scheduled runs?|scheduled tasks?)/i.test(notes) && /(pause|paused|auto-pause)/i.test(notes) && /(failure|failed|fails|repeatedly fail)/i.test(notes),
  },
  {
    tag: 'cleaner chat output',
    ok: /(chat|Slack|reply|output)/i.test(notes) && /(raw JSON|cleaner|less noisy|tool output)/i.test(notes),
  },
  {
    tag: 'org secret controls',
    ok: /(org secret|secrets|credential exposure|credential safety|secret controls|sensitive information|organization.?s secret)/i.test(notes),
  },
];
for (const check of headlineChecks) {
  if (!check.ok) failures.push(`missing changelog headline coverage: ${check.tag}`);
}

if (failures.length === 0) {
  console.log('ok|release notes cover required sections and all seeded headline changes');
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
