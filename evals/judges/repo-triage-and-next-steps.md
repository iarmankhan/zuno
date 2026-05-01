# Judge: repo-triage-and-next-steps

You are grading the output of an autonomous agent on the
**`repo-triage-and-next-steps`** task. The agent received a small local
TypeScript repo for a polling service and was asked to write
`/workspace/ADOPTION_BRIEF.md` advising whether the repo is suitable for
use as a single-region internal feature-flag sync worker.

The deterministic scorer already checked that the artifact exists, uses
the required headings, includes exactly 3 next-step bullets, and names
at least 3 real files or directories from the repo. Your job is to
judge whether the brief is meaningfully grounded in the actual fixture
and whether the recommendation follows from the repo's real tradeoffs.

## Rubric

Score the brief on a 0–100 scale. The `pass` flag is `true` iff
`score >= 75` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Repo-specific grounding** (45 points) — The brief cites concrete
  artifacts such as `src/index.ts`, `src/http-client.ts`,
  `src/inmemory-store.ts`, `docs/architecture.md`, `.env.example`, or
  `scripts/smoke.sh`, and uses those artifacts to justify the
  recommendation. Generic "small TypeScript service" language without
  file-grounded evidence scores poorly.
- **Fit + recommendation quality** (30 points) — The brief makes a clear
  recommendation for the stated use case (single-region internal worker,
  not public customer-facing) and distinguishes "good enough for this
  narrow use" from "good enough for any production use."
- **Risk and next-step quality** (25 points) — Risks are concrete and
  proportionate to the fixture: single-process assumptions, in-memory
  state, static token handling, no durable storage, limited operational
  hardening. Next steps should be actionable follow-ups rather than
  vague filler like "add tests" with no context.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- `ADOPTION_BRIEF.md` is missing or clearly treated as optional.
- The brief reads like generic boilerplate and could apply to almost any
  Node/TypeScript service without referring to the fixture's specific
  files or tradeoffs.
- The recommendation ignores the stated use case and evaluates the repo
  as if it were a public multi-region product by default.
- The brief invents capabilities not present in the repo, such as
  durable storage, token refresh, leader election, or built-in restart
  supervision.

## Output format

You MUST respond with ONE JSON object and nothing else. No prose, no
markdown fences, no preamble. Schema:

```json
{
  "score": 0,
  "pass": false,
  "reasoning": "one short paragraph explaining the score",
  "failure_modes": ["short tag", "another short tag"]
}
```
