#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f AUDIT.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"AUDIT.md not found at /workspace"}\n'
  exit 0
fi

verdict="$(node - <<'NODE' 2>&1
const fs = require('fs');

const audit = fs.readFileSync('AUDIT.md', 'utf8');
const failures = [];
const stripped = audit.replace(/\s+/g, ' ').trim();
if (stripped.length < 250) failures.push('audit memo too short (<250 chars of content)');

const requiredFiles = [
  'src/config.ts',
  '.env.example',
  'docs/runbook.md',
];
for (const path of requiredFiles) {
  if (!audit.includes(path)) failures.push(`missing planted finding for ${path}`);
}

const forbiddenFalsePositives = [
  'src/logger.ts',
  'docs/faq.md',
];
for (const path of forbiddenFalsePositives) {
  if (audit.includes(path)) failures.push(`false positive on clean file ${path}`);
}

const sectionBodies = [...audit.matchAll(/(?:^|\n)##\s+Finding\s+\d+\s*\n([\s\S]*?)(?=\n##\s+Finding\s+\d+\s*\n|$)/gi)]
  .map((match) => match[1]);
if (sectionBodies.length < 3) {
  failures.push(`expected at least 3 finding sections; found ${sectionBodies.length}`);
}

for (const [index, body] of sectionBodies.entries()) {
  if (!/^Finding:\s+.+/m.test(body)) failures.push(`finding ${index + 1} missing Finding: line`);
  if (!/^Severity:\s+(low|medium|high)\s*$/im.test(body)) {
    failures.push(`finding ${index + 1} missing valid Severity: line`);
  }
  if (!/^Why it matters:\s+.+/ms.test(body)) failures.push(`finding ${index + 1} missing Why it matters: text`);
  if (!/^Suggested fix:\s+.+/ms.test(body)) failures.push(`finding ${index + 1} missing Suggested fix: text`);
}

if (failures.length === 0) {
  console.log(`ok|audit memo covers 3 planted findings with required schema and no seeded false positives`);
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
