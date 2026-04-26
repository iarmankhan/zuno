# Bundled skill: `dispatch-plan`

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

A bundled skill (under `org-active-skills/dispatch-plan/`) that codifies the "read plan.md → fan out one `delegate_task` per checkbox-item → gather results" pattern. The skill is markdown + frontmatter only — no harness changes. It lives alongside the other M1 bundled skills in the seed `org-active-skills/` tree.

Per TECH_SPEC §M2: "`dispatch-plan` skill ships here, paired with `delegate_task`. (Cut from M1 — the planning-only-no-fan-out version was a half-feature.)"

The skill body documents:
- When to invoke (parent has a plan.md with multiple actionable items).
- How to read the plan and partition items into batches.
- The exact `delegate_task` invocation shape (goal phrasing, what context to include, which toolsets to scope each child to).
- What to do with the returned `{ status, artifact_path, one_line_note }` array — write a summary back into `plan.md`, mark items as done, then return final text.

Pure documentation skill: no supporting scripts. The agent loads it on demand via `load_skill('dispatch-plan')`.

See TECH_SPEC §M2 (Sub-agents bullet), §3.4 (`SkillRepository`), §"Skills" in PRD §Implementation Decisions.

## Acceptance criteria

- [ ] `org-active-skills/dispatch-plan/SKILL.md` exists with valid frontmatter (`name: dispatch-plan`, `description`, `tools_required: ['delegate_task', 'read', 'write']`).
- [ ] Skill body covers: when-to-use, plan-reading template, exact `delegate_task` arg shape, gather pattern, plan.md-writeback pattern.
- [ ] `pnpm --filter @zuno/skills test` recognizes the skill via `list({ scope: 'org' })`.
- [ ] An integration test in `tests/e2e` (gated by `RUN_REAL_E2E=1`) exercises a fixture with a 3-item plan: verifies 3 `agent.subagent.dispatched` events land, then 3 `agent.subagent.completed`, then a parent message that summarizes all three.
- [ ] Manual demo: agent given "refactor every API route in this project" against a 5-route fixture dispatches 5 children and produces an updated `plan.md` with checkboxes flipped.

## Blocked by

- `23-delegate-task-primitive.md`

## User stories addressed

- 4 (hours-long tasks)
- 5 (live progress on plan view)
- 47 (dispatch sub-agents on independent sub-tasks)
- 49 (write findings to plan.md and journal.md)
