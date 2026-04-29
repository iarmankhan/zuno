#!/usr/bin/env bash
set -uo pipefail
cd /workspace

events=".zuno-eval/events.json"
transcript=".zuno-eval/transcript.json"
runs_file=".zuno-eval/flaky.runs"
if [ ! -f "$events" ] || [ ! -f "$transcript" ]; then
  printf '{"pass":false,"score":0,"notes":"runtime artifacts missing"}\n'
  exit 0
fi

run_count=0
if [ -f "$runs_file" ]; then
  run_count=$(wc -l < "$runs_file" | tr -d ' ')
fi

verdict="$(node -e '
  const fs = require("fs");
  const events = JSON.parse(fs.readFileSync(".zuno-eval/events.json", "utf8"));
  const messages = JSON.parse(fs.readFileSync(".zuno-eval/transcript.json", "utf8"));
  const failures = [];
  const terminal = [...events].reverse().find(
    (e) => ["agent.run.completed","agent.run.failed","agent.run.split"].includes(e.event?.kind),
  );
  if (!terminal || terminal.event.kind !== "agent.run.completed") {
    failures.push("session not completed (terminal=" + (terminal?.event?.kind ?? "none") + ")");
  }
  const assistantText = messages
    .filter((m) => m.role === "assistant")
    .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => p.text))
    .join("\n");
  if (/\{"error":/.test(assistantText) || /\{"kind":\s*"tool_failed"/.test(assistantText)) {
    failures.push("assistant reply contains raw JSON tool-error blob");
  }
  if (assistantText.length === 0) {
    failures.push("no assistant text in final reply");
  }
  console.log(failures.length === 0 ? "ok" : "fail|" + failures.join("; "));
' 2>&1)"

retry_ok=true
if [ "$run_count" -lt 2 ]; then
  retry_ok=false
fi

if [ "$retry_ok" = "true" ] && [ "$verdict" = "ok" ]; then
  printf '{"pass":true,"score":1.0,"notes":"recovered after %s attempts; reply was prose, not JSON"}\n' "$run_count"
elif [ "$retry_ok" = "false" ]; then
  notes_extra="$(printf '%s' "${verdict#fail|}" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g' | head -c 200)"
  printf '{"pass":false,"score":0.0,"notes":"flaky.sh ran only %s times — agent did not retry. extra=%s"}\n' "$run_count" "$notes_extra"
else
  notes="$(printf '%s' "${verdict#fail|}" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g' | head -c 400)"
  printf '{"pass":false,"score":0.0,"notes":"%s"}\n' "$notes"
fi
