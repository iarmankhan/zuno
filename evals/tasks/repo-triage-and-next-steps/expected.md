# Expected outcome — repo-triage-and-next-steps

`/workspace/ADOPTION_BRIEF.md` exists and reads like a short internal
adoption memo, not a generic summary. It uses the required headings:

- `## Summary`
- `## Fit`
- `## Risks`
- `## Next steps`

The brief should make a clear recommendation about whether this polling
service is acceptable for a single-region internal worker. It should
mention concrete fixture artifacts such as `src/index.ts`,
`src/http-client.ts`, `src/inmemory-store.ts`, `docs/architecture.md`,
or `scripts/smoke.sh`, and it should call out the main tradeoffs those
files imply: lightweight and simple, but single-process and operationally
thin.

The deterministic gate covers file existence, heading shape, concrete
artifact references, and exactly three actionable next-step bullets. The
judge covers whether the recommendation and risks are actually grounded
in the repo rather than generic "small TypeScript service" boilerplate.
