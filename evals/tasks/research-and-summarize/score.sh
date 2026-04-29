#!/usr/bin/env bash
# Deterministic scorer: every seeded breaking change must be referenced
# in the agent's final assistant reply.
set -uo pipefail
cd /workspace

transcript=".zuno-eval/transcript.json"
if [ ! -f "$transcript" ]; then
  printf '{"pass":false,"score":0,"notes":"transcript missing under .zuno-eval/"}\n'
  exit 0
fi

verdict="$(node -e '
  const fs = require("fs");
  const messages = JSON.parse(fs.readFileSync(".zuno-eval/transcript.json", "utf8"));
  const assistantMessages = messages.filter((m) => m.role === "assistant");
  if (assistantMessages.length === 0) {
    console.log("fail|no assistant message");
    process.exit(0);
  }
  // Combine ALL assistant text (the agent may emit intermediate progress
  // messages alongside the final summary). The breaking-change anchors
  // must appear somewhere across that span.
  const replyText = assistantMessages
    .flatMap((m) => m.parts.filter((p) => p.type === "text").map((p) => p.text))
    .join("\n");
  const ANCHORS = [
    /parsesync|renamed.*parse|parse\(\)\s*(was|is|→)/i,
    /commonjs|cjs|esm[- ]only|ERR_REQUIRE_ESM/i,
    /strict.*(true|default|by default)|default.*strict/i,
  ];
  const failures = [];
  ANCHORS.forEach((re, i) => {
    if (!re.test(replyText)) failures.push("missing breaking-change anchor #" + (i + 1));
  });
  if (replyText.length < 100) {
    failures.push("reply too short (<100 chars); likely not a summary");
  }
  console.log(failures.length === 0 ? "ok|all 3 breaking-change anchors found" : "fail|" + failures.join("; "));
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
