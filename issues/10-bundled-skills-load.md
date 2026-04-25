# Bundled skills load and pass frontmatter validation

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The four M1 bundled skills (`skills/git/`, `skills/npm/`, `skills/journal-this/`, `skills/memory/`) already exist as markdown. This ticket verifies they pass through `SkillRepository.load` cleanly: frontmatter validates, body passes threat scan, supporting files (none yet) load.

Add an integration test in `packages/skills/` that points the fs repository at the workspace root `skills/` directory and asserts each of the four loads without error and surfaces the expected `name` / `description`.

## Acceptance criteria

- [ ] All four bundled skills load via `SkillRepository.load`.
- [ ] Frontmatter on each skill validates against `SkillFrontmatterSchema`.
- [ ] None trigger `_INJECTION_PATTERNS`.
- [ ] `list(scope)` returns all four when discovery is pointed at the bundled directory.
- [ ] `/skill:git`, `/skill:npm`, `/skill:journal-this`, `/skill:memory` all resolve.
- [ ] If a future skill author adds a malformed bundled skill, CI fails (loud signal, not silent skip).

## Blocked by

- `03-skills-fs-repository.md`

## User stories addressed

- 13 (skill as markdown file)
