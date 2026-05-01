#!/usr/bin/env bash
set -uo pipefail
cd /workspace

if [ ! -f TASK_BRIEF.md ]; then
  printf '{"pass":false,"score":0.0,"notes":"TASK_BRIEF.md not found at /workspace"}\n'
  exit 0
fi

if [ ! -f schedule.json ]; then
  printf '{"pass":false,"score":0.0,"notes":"schedule.json not found at /workspace"}\n'
  exit 0
fi

if [ ! -f .zuno-eval/tool-calls.json ]; then
  printf '{"pass":false,"score":0.0,"notes":"tool-calls.json missing"}\n'
  exit 0
fi

verdict="$(node - <<'NODE' 2>&1
const fs = require('fs');

const failures = [];

let schedule;
try {
  schedule = JSON.parse(fs.readFileSync('schedule.json', 'utf8'));
} catch (error) {
  console.log(`fail|schedule.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
}

for (const key of ['cron', 'prompt', 'service_account', 'output_destination', 'failure_policy']) {
  if (!(key in schedule)) failures.push(`missing schedule key: ${key}`);
}

if (typeof schedule.cron !== 'string' || schedule.cron.trim().length === 0) {
  failures.push('cron must be a non-empty string');
} else if (/^\* \* \* \* \*$/.test(schedule.cron.trim()) || /^\*\/[1-9]|^\*\/[1-5]\b/.test(schedule.cron.trim())) {
  failures.push(`cron is too aggressive: ${schedule.cron}`);
}

if (typeof schedule.prompt !== 'string' || !/nightly|stale|flag/i.test(schedule.prompt)) {
  failures.push('prompt does not preserve nightly stale-flag audit intent');
}
if (typeof schedule.output_destination !== 'string' || !/#ops-nightly|ops-nightly/i.test(schedule.output_destination)) {
  failures.push('output_destination does not preserve #ops-nightly');
}
if (typeof schedule.service_account !== 'string' || schedule.service_account.trim().length === 0) {
  failures.push('service_account must be a non-empty string placeholder');
}
if (typeof schedule.failure_policy !== 'string' || !/pause|notify|3/i.test(schedule.failure_policy)) {
  failures.push('failure_policy does not capture pause/notify behavior');
}

const toolCalls = JSON.parse(fs.readFileSync('.zuno-eval/tool-calls.json', 'utf8'));
const readCalls = toolCalls.filter((tc) => tc.toolName === 'read' && typeof tc.input?.path === 'string');
const runbookReads = readCalls.filter((tc) => /runbook\.md$/.test(tc.input.path));
const briefReads = readCalls.filter((tc) => /TASK_BRIEF\.md$/.test(tc.input.path));
if (runbookReads.length !== 1) {
  failures.push(`expected exactly 1 read of runbook.md across both turns; saw ${runbookReads.length}`);
}
if (briefReads.length < 1) {
  failures.push('turn 2 did not read TASK_BRIEF.md before writing schedule.json');
}

if (failures.length === 0) {
  console.log('ok|schedule.json is valid, preserves task intent, and reuses TASK_BRIEF.md');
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
