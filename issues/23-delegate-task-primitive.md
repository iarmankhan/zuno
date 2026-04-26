# Sub-agents: `delegate_task` primitive

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The single sub-agent primitive. Adds an 8th built-in tool `delegate_task(goal, context, toolsets?, isolated?)` to `packages/agent-loop/src/built-in-tools.ts` and wires the parent/child lifecycle through `Storage.tasks` + the worker.

Behavior (per TECH_SPEC §M2 "Sub-agents" + PRD §"Sub-agents"):

1. Parent's `delegate_task` call creates one or more rows in `tasks` (one per child for batch mode), each with a child `agent_session` pre-created and seeded with `goal` + `context` as the user message. The child gets a fresh conversation, its own `task_id`, and the parent's `working_copy_id` unless `isolated=true` (then a fresh working copy off the same base snapshot).
2. Children's blocked tools (always stripped from their toolset): `delegate_task`, `clarify`, `memory` writes, `send_message`. Configurable `toolsets` further narrows.
3. Parent session flips to `state.kind = 'waiting_on_children'` carrying the child task IDs; the parent worker releases (yielding pattern).
4. When all children flip terminal (`completed | failed | cancelled`), the harness re-enqueues the parent. The parent's next turn sees a synthetic tool message containing the array of `{ status, artifact_path, one_line_note }` per child.
5. Caps: depth=1 default (configurable up to 3 via session config), concurrency=3 parallel default. Recursive delegation is rejected at dispatch time when depth would exceed cap.

See TECH_SPEC §M2 line "Sub-agents", §3.1 (`tasks` table), §6 (events: `agent.subagent.dispatched` / `agent.subagent.completed`).

## Acceptance criteria

- [ ] `delegate_task` tool exposed in the harness alongside the other 7; Zod input + output schemas.
- [ ] Parent state transitions to `waiting_on_children` on dispatch; an `agent.subagent.dispatched` event lands per child.
- [ ] Children inherit parent's `working_copy_id` by default; `isolated=true` gets a fresh snapshot off the same base.
- [ ] Children cannot call `delegate_task` (recursion blocked) by default; configurable max depth=3.
- [ ] When a child hits a terminal state, `agent.subagent.completed` fires with `{ status, artifactPath, oneLineNote }`.
- [ ] Re-enqueue: the parent's next turn observes a tool-result message describing each child; the loop dispatches the parent again automatically.
- [ ] Concurrency cap=3: 5 children dispatched in batch mode → 3 run at once, 2 queue.
- [ ] Integration test: parent dispatches 3 children, kills the parent worker mid-run, asserts children continue and the parent is re-picked-up after restart with all child results visible.

## Blocked by

- `21-storage-workspaces-working-copies-memory.md`
- `22-api-gateway-workspace-provisioning.md`

## User stories addressed

- 4 (hours-long tasks)
- 47 (dispatch sub-agents on independent sub-tasks)
- 48 (durable artifacts survive worker crashes)
