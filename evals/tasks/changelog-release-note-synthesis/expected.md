# Expected outcome — changelog-release-note-synthesis

`/workspace/RELEASE_NOTES.md` exists and reads like a short
customer-facing release summary, not an internal engineering changelog.
It uses the required headings:

- `## What changed`
- `## Why it matters`
- `## Upgrade notes`

The note should mention all seeded headline changes from the fixture:

- Slack follow-up threads now keep workspace state across replies
- Scheduled runs pause automatically after repeated failures
- File/tool output in chat is cleaner and no longer leaks raw JSON
- New org secret controls reduce accidental credential exposure

The deterministic gate covers artifact existence, section shape, and
headline coverage. The judge covers tone, concision, and whether the
output actually translates the changelog into non-engineer language.
