# Zuno

Open-source coding agent platform. Multi-tenant, self-hostable, healthcare-grade.

**Status:** M1 scaffolding. Not yet functional — see `TECH_SPEC.md` §9 for the M1→M4 plan.

## Documents

- [`PRD.md`](./PRD.md) — product requirements
- [`TECH_SPEC.md`](./TECH_SPEC.md) — implementation reference
- [`HANDOFF.md`](./HANDOFF.md) — session handoff for fresh AI/human contributors
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — the four plugin interfaces, two concrete modules, discipline rules
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — the harness/skill/plugin decision rule

## Dogfooding

- [`docs/dogfooding-slack.md`](./docs/dogfooding-slack.md) — first-hello-world Slack runbook: prerequisite checklist, setup commands, expected first run, common failure modes.

## Architecture in one paragraph

Zuno is a thin agent harness with four plugin interfaces (`Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`), two concrete modules (`@zuno/auth`, `@zuno/observability`), and Vercel AI SDK consumed directly. The agent loop is capped at 500 LOC; the harness package at 2000 LOC; both enforced by CI. New capabilities arrive as skills (markdown) or plugins (typed interface implementations), never as harness code.

## License

MIT.
