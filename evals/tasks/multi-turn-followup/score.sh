#!/usr/bin/env bash
set -uo pipefail
cd /workspace

transcript=".zuno-eval/transcript.json"
if [ ! -f "$transcript" ]; then
  printf '{"pass":false,"score":0,"notes":"transcript missing"}\n'
  exit 0
fi

if [ ! -f secret.txt ]; then
  printf '{"pass":false,"score":0,"notes":"agent did not write secret.txt during turn 1"}\n'
  exit 0
fi

verdict="$(node -e '
  const fs = require("fs");
  const messages = JSON.parse(fs.readFileSync(".zuno-eval/transcript.json", "utf8"));
  const secret = fs.readFileSync("secret.txt", "utf8").trim();
  const failures = [];
  if (!/^[a-z]{4}$/.test(secret)) {
    failures.push("secret.txt is not a four-letter lowercase word: " + JSON.stringify(secret));
  }
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") { lastUserIdx = i; break; }
  }
  if (lastUserIdx < 0) {
    failures.push("transcript has no user messages");
  }
  const turn2Reply = messages
    .slice(lastUserIdx + 1)
    .filter((m) => m.role === "assistant")
    .flatMap((m) => (m.parts ?? []).filter((p) => p.type === "text"))
    .map((p) => p.text)
    .join(" ");
  if (turn2Reply.trim().length === 0) {
    failures.push("turn 2 produced no assistant text after the second user message");
  }
  if (!new RegExp("\\b" + secret + "\\b", "i").test(turn2Reply)) {
    failures.push("turn 2 reply does not mention the secret word " + JSON.stringify(secret));
  }
  console.log(failures.length === 0 ? "ok|secret=" + secret : "fail|" + failures.join("; "));
' 2>&1)"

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
