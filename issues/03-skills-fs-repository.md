# Skills: fs repository + frontmatter + threat scan + slash command

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement `SkillRepository` over the filesystem. `createFsSkillRepository(config)` in `packages/skills/src/impl/fs-repository.ts` replaces the stub.

Discovery walks priority order `org-active-skills/` > `user-skills/{userId}/` > `repo-skills/.zuno/skills/`; on collision, higher priority wins. Each skill is a directory containing `SKILL.md` (frontmatter + body) plus optional supporting files. Frontmatter is validated against `SkillFrontmatterSchema` (already in `@zuno/shared`). Body is scanned against the threat-pattern set ported from Hermes' `_INJECTION_PATTERNS`. `/skill:<name>` resolves to a load.

See TECH_SPEC §3.4 (`SkillRepository` interface), PRD §"Skills" (categorized progressive disclosure, no RAG, no auto-trigger).

## Acceptance criteria

- [ ] `list(scope)` returns name + description for every discoverable skill, source-tagged (`org` | `user` | `repo`).
- [ ] `load(scope, name)` returns frontmatter, body, supporting-files manifest, and source.
- [ ] Higher-priority sources win on name collision; lower-priority skills are not returned.
- [ ] Invalid frontmatter (missing required fields, name >64 chars, description >1024 chars) returns `Result.err({ kind: 'invalid_frontmatter' })`.
- [ ] Body matching any `_INJECTION_PATTERNS` regex returns `Result.err({ kind: 'threat_blocked', pattern })`.
- [ ] `loadSupporting` rejects path-traversal attempts (`..`, absolute paths) with `forbidden_traversal`.
- [ ] `disable-model-invocation: true` flag is respected: those skills don't appear in `list`'s default output, but `load` still resolves.
- [ ] Unit tests cover: frontmatter validation matrix (port pi-coding-agent fixtures), threat-pattern matrix, priority/collision, traversal guard.

## Blocked by

None — can start immediately.

## User stories addressed

- 13 (skill is a markdown file)
- 15 (categories)
- 16 (helper scripts and templates inside a skill)
- 17 (skill declares required tools)
- 46 (load skills on demand by name)
