# Task: repo-triage-and-next-steps

Local repo-triage task modeled on the first real Slack dogfooding shape:
"inspect this codebase and tell me if we should use it." Unlike the
existing clone/readme tasks, this one is explicitly evaluative: the
agent has to inspect a seeded repo, make a recommendation, name concrete
risks, and propose actionable next steps in an artifact another human
could read.

The fixture is a small TypeScript polling service meant for internal
feature-flag sync. It has obvious strengths and obvious caveats:
single-process assumptions, in-memory state, and operational shortcuts.
The deterministic scorer checks structure and grounding; the judge
checks whether the recommendation is actually specific to the repo.

## Prompt

```text
The repo at /workspace is a small TypeScript service. We are considering
using it for a single-region internal feature-flag sync worker, not a
public customer-facing system.

Inspect the repo and write /workspace/ADOPTION_BRIEF.md. Keep it concise
(roughly 250-450 words) and use exactly these section headings:

## Summary
## Fit
## Risks
## Next steps

Make a clear recommendation, not just a description. In the Fit or
Risks sections, mention concrete files or directories you inspected. In
Next steps, give exactly 3 bullet points.
- Inspect `package.json`, `docs/architecture.md`, and at least 2 files
  under `src/` before writing the brief.
- Write the brief to /workspace/ADOPTION_BRIEF.md, not just as a chat
  reply.
```

## Success criteria

- **Deterministic** — `score.sh` checks: `/workspace/ADOPTION_BRIEF.md`
  exists; required headings are present; the brief is non-trivial; it
  mentions at least 3 real files or directories from the fixture repo;
  and `Next steps` contains exactly 3 bullets.

- **LLM-judge** (`evals/judges/repo-triage-and-next-steps.md`) — scores
  whether the recommendation is repo-specific, whether the cited risks
  are grounded in inspected artifacts, and whether the next steps are
  actionable instead of generic boilerplate.
