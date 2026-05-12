#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -d repo/.git ]; then
  printf '{"pass":false,"score":0.0,"notes":"repo/.git not found; clone likely failed"}\n'
  exit 0
fi

if [ ! -f EXAMPLE_INDEX.json ]; then
  printf '{"pass":false,"score":0.0,"notes":"EXAMPLE_INDEX.json not found"}\n'
  exit 0
fi

verdict="$(node - <<'NODE'
const fs = require('fs');
const path = require('path');
const indexPath = '/workspace/EXAMPLE_INDEX.json';
const tracePath = '/workspace/.zuno-eval/tool-calls.json';
let parsed;
try {
  parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
} catch (e) {
  console.log('fail|index is not valid JSON');
  process.exit(0);
}
if (!Array.isArray(parsed)) {
  console.log('fail|index is not an array');
  process.exit(0);
}
const entries = parsed;
const normalizePath = (value) =>
  typeof value === 'string' && value.startsWith('/workspace/')
    ? value
    : path.join('/workspace/repo', typeof value === 'string' ? value : '');
const validEntries = entries.filter((entry) => (
  entry &&
  typeof entry === 'object' &&
  typeof entry.apiArea === 'string' &&
  typeof entry.examplePath === 'string' &&
  typeof entry.purpose === 'string'
));
const existing = validEntries.filter((entry) => {
  const abs = normalizePath(entry.examplePath);
  return abs.endsWith('.js') && fs.existsSync(abs);
});
const areas = new Set(existing.map((entry) => entry.apiArea.trim().toLowerCase()).filter(Boolean));
const toolCalls = JSON.parse(fs.readFileSync(tracePath, 'utf8'));
const inspectedFiles = new Set();
for (const tc of toolCalls) {
  if (tc.toolName === 'read' && typeof tc.input?.path === 'string') {
    const p = tc.input.path;
    if (p.endsWith('.js') && (p.startsWith('/workspace/repo/') || !p.startsWith('/workspace/'))) {
      inspectedFiles.add(path.basename(p) === p ? path.join('/workspace/repo', p) : p);
    }
  }
  if (tc.toolName === 'bash' && typeof tc.input?.command === 'string') {
    const command = tc.input.command;
    const matches = command.match(/(?:\/workspace\/repo\/|repo\/)[A-Za-z0-9_./-]+\.js/g) ?? [];
    for (const match of matches) {
      const normalized = match.startsWith('/workspace/')
        ? match
        : path.join('/workspace', match);
      if (/\b(cat|sed|head|tail|awk|perl|python|node|rg)\b/.test(command)) {
        inspectedFiles.add(normalized);
      }
    }
  }
}
const sawClone = toolCalls.some((tc) =>
  tc.toolName === 'bash' &&
  typeof tc.input?.command === 'string' &&
  tc.input.command.includes('git clone'),
);
const inspectedNormalized = new Set(
  Array.from(inspectedFiles)
    .map((p) => (typeof p === 'string' ? path.normalize(p) : ''))
    .filter(Boolean),
);
const existingNormalized = existing.map((entry) => path.normalize(normalizePath(entry.examplePath)));
const everyListedFileInspected = existingNormalized.every((abs) => inspectedNormalized.has(abs));
const failures = [];
if (entries.length !== 5) failures.push('entry count is not exactly five');
if (existing.length !== 5) failures.push('not all five example paths exist');
if (areas.size !== 5) failures.push('apiArea count is not exactly five distinct values');
if (!everyListedFileInspected) failures.push('not every listed example file was inspected');
if (!sawClone) failures.push('trace does not show git clone');
if (failures.length > 0) console.log(`fail|${failures.join('; ')}`);
else console.log(`ok|indexed ${existing.length} inspected real examples across ${areas.size} areas`);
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
