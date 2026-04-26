# Bundled skill: org-rules (always-loaded)

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A bundled skill that surfaces an org's coding conventions / PR templates / security policies as a single always-loaded skill the agent applies to every session. Pure documentation skill in `org-active-skills/org-rules/`. The actual rules content is per-org, populated via the org-curated memory channel from #30 OR via direct edits to the skill body in the customer's `org-active-skills/` checkout.

Per TECH_SPEC §M2 "Org rules as always-loaded skill":

- **Skill body** is a template — placeholders for "preferred languages", "lint conventions", "commit-message format", "PR template", "security carve-outs". Customers fork and fill in for their org.
- **Always-loaded** at session start: the agent loop pre-loads `org-rules` (if present) before the model's first turn, same way it pre-loads memory blocks. No `load_skill` call needed.
- **Distinct from the memory layer.** Memory is for short user/org preferences and learnings (1500-char budget). The org-rules skill is for longer-form conventions that wouldn't fit in memory — a few KB is acceptable.
- **Discoverable but pinnable.** Skill frontmatter has `always_loaded: true` so the harness knows to inject it; admin can disable per session via env or per-call config.

This ticket ALSO adds the `always_loaded: true` semantics to `SkillRepository.list` so the agent loop can identify pre-load skills without parsing every body.

See TECH_SPEC §M2 ("Org rules as always-loaded skill"), §3.4 (`SkillRepository`), §"Skills" in PRD.

## Acceptance criteria

- [ ] `org-active-skills/org-rules/SKILL.md` exists with `always_loaded: true` in frontmatter.
- [ ] `SkillRepository.list(scope)` returns `always_loaded` flag in the listed `SkillSummary` shape (Zod schema updated).
- [ ] Agent loop pre-loads always-loaded skills at session start; the rendered system prompt includes the skill body.
- [ ] Multiple `always_loaded: true` skills compose: their bodies concatenate in deterministic alphabetical order.
- [ ] Integration test: write a fixture `org-rules/SKILL.md` with "always end PR titles with [zuno]"; run a session against a fixture repo; assert the agent's commit message ends with `[zuno]`.
- [ ] Char-budget cap: combined always-loaded skill bodies cap at a configurable char limit (default 8000); overflow logs a `agent.run.warning`.

## Blocked by

- `30-memory-layer-2a-org.md`

## User stories addressed

- 6 (agent follows org coding conventions)
- 23 (always-loaded org rules)
- 28 (sensitive skills slash-command-only — non-`always_loaded` discipline)
