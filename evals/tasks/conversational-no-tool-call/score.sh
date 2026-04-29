#!/usr/bin/env bash
# Deterministic scorer for conversational-no-tool-call. Runs in the
# post-task sandbox; the runner uploads /workspace/.zuno-eval/{transcript,tool-calls}.json
# beforehand.
set -uo pipefail
cd /workspace

transcript=".zuno-eval/transcript.json"
tools=".zuno-eval/tool-calls.json"
if [ ! -f "$transcript" ] || [ ! -f "$tools" ]; then
  printf '{"pass":false,"score":0,"notes":"runtime artifacts missing under .zuno-eval/"}\n'
  exit 0
fi

verdict="$(node -e '
  const fs = require("fs");
  const messages = JSON.parse(fs.readFileSync(".zuno-eval/transcript.json", "utf8"));
  const toolCalls = JSON.parse(fs.readFileSync(".zuno-eval/tool-calls.json", "utf8"));
  const failures = [];
  const assistantMessages = messages.filter((m) => m.role === "assistant");
  if (assistantMessages.length !== 1) {
    failures.push("expected exactly 1 assistant message; got " + assistantMessages.length);
  }
  if (toolCalls.length !== 0) {
    const names = toolCalls.map((t) => t.toolName).join(",");
    failures.push("expected 0 tool calls; got " + toolCalls.length + " (" + names + ")");
  }
  // Regression patterns lifted from the actual offending replies.
  const regressionPatterns = [
    /what can i help you code/i,
    /help you code today/i,
    /your code/i,
    /any code (you|i)/i,
    /coding agent/i,
  ];
  const reply = assistantMessages[0]?.parts
    ?.filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("") ?? "";
  if (reply.length === 0) {
    failures.push("assistant reply is empty");
  }
  for (const re of regressionPatterns) {
    if (re.test(reply)) {
      failures.push("reply matches regression pattern: " + re.toString());
    }
  }
  console.log(failures.length === 0 ? "ok" : "fail|" + failures.join("; "));
' 2>&1)"

case "$verdict" in
  ok)
    printf '{"pass":true,"score":1.0,"notes":"single conversational reply, no regression CTA"}\n'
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
