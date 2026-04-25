---
name: journal-this
description: Append progress and findings to journal.md inside the working copy. Use when something is worth remembering across compaction or worker restart but doesn't belong in plan.md. Keep entries terse — one or two sentences.
category: workflow
---

# journal-this

`journal.md` is your durable scratch surface. It survives compaction, worker restart, and session split. Use it for:

- Decisions you made and why (so a future you can retrace).
- Surprises (the test was failing for a reason different from what you expected).
- Things you tried that did NOT work, with one-line reason.

Do NOT use it for:

- The plan — that lives in `plan.md`.
- Verbatim tool output — link or summarize.
- Multi-paragraph prose — keep entries to a sentence or two.

Format:

```
## YYYY-MM-DD HH:MM — short subject
One-sentence note.
```

Append, never rewrite.
