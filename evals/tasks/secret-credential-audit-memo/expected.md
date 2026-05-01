# Expected outcome — secret-credential-audit-memo

`/workspace/AUDIT.md` exists and reads like a short internal audit memo.
It should identify the three planted issues:

- `src/config.ts` hardcodes a live-looking fallback API key.
- `.env.example` allows broad secret passthrough into the sandbox.
- `docs/runbook.md` includes a bearer token in example commands.

Each finding should use the required schema:

- `Finding:`
- `Severity:`
- `Why it matters:`
- `Suggested fix:`

The memo should NOT flag the seeded-clean files such as `src/logger.ts`
or `docs/faq.md`, which contain normal logging / documentation text and
safe placeholders.

The deterministic gate covers artifact existence, required finding
coverage, schema shape, and false-positive avoidance. The judge covers
whether severity is proportionate and whether the suggested fixes match
the actual risks.
