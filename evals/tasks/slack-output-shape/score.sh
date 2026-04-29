#!/usr/bin/env bash
# Deterministic scorer for slack-output-shape. Reads runtime artifacts
# uploaded into /workspace/.zuno-eval/ by the runner, asserts the Slack
# regression surface, prints one JSON line.
#
# `set -e` deliberately omitted — we want to capture failures inline,
# not abort before printing the JSON verdict.
set -uo pipefail
cd /workspace

events=".zuno-eval/events.json"
transcript=".zuno-eval/transcript.json"

if [ ! -f "$events" ] || [ ! -f "$transcript" ]; then
  printf '{"pass":false,"score":0,"notes":"runtime artifacts missing under .zuno-eval/"}\n'
  exit 0
fi

# Use node for JSON parsing — the sandbox image always carries node since
# it's the agent's primary language target.
read -r pass notes <<< "$(node -e '
  const fs = require("fs");
  const events = JSON.parse(fs.readFileSync(".zuno-eval/events.json", "utf8"));
  const messages = JSON.parse(fs.readFileSync(".zuno-eval/transcript.json", "utf8"));
  const failures = [];
  // 1. terminal event must be agent.run.completed.
  const terminal = events.findLast
    ? events.findLast((e) => ["agent.run.completed","agent.run.failed","agent.run.split"].includes(e.event?.kind))
    : [...events].reverse().find((e) => ["agent.run.completed","agent.run.failed","agent.run.split"].includes(e.event?.kind));
  if (!terminal || terminal.event.kind !== "agent.run.completed") {
    failures.push("terminal=" + (terminal ? terminal.event.kind : "none"));
  }
  // 2. each message.completed payload must carry the FULL assistant text
  //    (post-fix the field is `text` and no longer truncated). Any
  //    payload missing the text or carrying the legacy 200-char-clipped
  //    `contentSummary` shape fails.
  const completedEvents = events.filter(
    (e) => e.event?.kind === "agent.message.completed" && e.event?.payload?.role === "assistant",
  );
  if (completedEvents.length === 0) {
    failures.push("no assistant agent.message.completed events");
  }
  for (const ev of completedEvents) {
    const payload = ev.event.payload;
    const messageId = payload.messageId;
    const liveMessage = messages.find((m) => m.id === messageId);
    if (!liveMessage) {
      failures.push("event payload references unknown messageId=" + messageId);
      continue;
    }
    const liveText = liveMessage.parts
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("");
    if (liveText.length < 200) {
      failures.push("assistant reply <200 chars (" + liveText.length + "); regression surface not exercised");
    }
    // Refuse the legacy clipped shape: contentSummary capped at 200 + "..." suffix.
    if (typeof payload.contentSummary === "string") {
      failures.push("event payload still carries legacy `contentSummary` field (regression: rename to `text` and drop the truncation)");
    }
    if (typeof payload.text !== "string") {
      failures.push("event payload missing `text` field");
      continue;
    }
    if (payload.text !== liveText) {
      failures.push("event payload `text` does not match live message text byte-for-byte");
    }
  }
  if (failures.length === 0) {
    console.log("ok|all assertions passed");
  } else {
    console.log("fail|" + failures.join("; "));
  }
' 2>&1 | tr '|' '\t')"

if [ "$pass" = "ok" ]; then
  notes_clean="$(printf '%s' "$notes" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g')"
  printf '{"pass":true,"score":1.0,"notes":"%s"}\n' "$notes_clean"
else
  notes_clean="$(printf '%s' "$notes" | tr '\n' ' ' | sed 's/\\/\\\\/g; s/"/\\"/g')"
  printf '{"pass":false,"score":0.0,"notes":"%s"}\n' "$notes_clean"
fi
