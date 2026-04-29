#!/usr/bin/env bash
# Deterministic scorer for clone-and-readme. Scoped to existence + shape;
# the judge handles prose quality.
set -uo pipefail
cd /workspace

if [ ! -f README.md ]; then
  printf '{"pass":false,"score":0,"notes":"README.md not found at project root"}\n'
  exit 0
fi

verdict="$(node -e '
  const fs = require("fs");
  const md = fs.readFileSync("README.md", "utf8");
  const failures = [];
  const stripped = md.replace(/\s+/g, " ").trim();
  if (stripped.length < 50) failures.push("README.md too short (<50 chars of content)");
  // Install / Setup heading — accept any of the common shapes.
  if (!/(^|\n)\s*##+\s*(install|setup|getting started|installation)/i.test(md)) {
    failures.push("missing Install/Setup heading");
  }
  if (!/(^|\n)\s*##+\s*(usage|example|quickstart|use|api)/i.test(md)) {
    failures.push("missing Usage/Example heading");
  }
  console.log(failures.length === 0 ? "ok|README has install + usage sections (" + stripped.length + " chars)" : "fail|" + failures.join("; "));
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
