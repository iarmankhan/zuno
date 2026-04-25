# Built-in tools wired to Sandbox

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement the seven built-in tools in `packages/agent-loop/src/built-in-tools.ts`. Each is a `Tool` with the schemas already exported from `@zuno/sandbox/interface`; each delegates to the corresponding `Sandbox` method. `load_skill` delegates to `SkillRepository.load`.

Tools: `read`, `write`, `edit`, `bash`, `fetch`, `glob`, `load_skill`. The set is closed — no external code may add to it. Tools surface failures via `Result.err({ kind: 'tool_failed', toolName, reason, retryable })`.

See TECH_SPEC §2 (built-in tools table + invariants).

## Acceptance criteria

- [ ] Each tool is exported as a typed `Tool<Input, Output>` with input/output schemas matching TECH_SPEC §2.
- [ ] `execute` calls the appropriate `Sandbox` (or `SkillRepository`) method, never invokes child processes directly.
- [ ] All seven tools accept `signal` from `ToolContext` and propagate to the sandbox layer.
- [ ] Schema mismatch (Zod parse fail) throws (programmer error). Sandbox/skill errors return `Result.err`.
- [ ] `load_skill` returns the loaded `SKILL.md` content + supporting files manifest.
- [ ] Unit tests: per tool, success path + at least one error path. No live sandbox required (use a mock `Sandbox`).
- [ ] `createBuiltinTools(sandbox, skillRepository)` returns a `readonly Tool[]` of length 7 with stable names.

## Blocked by

- `02-sandbox-local-docker-provision.md`
- `07-sandbox-exec-fetch-cancel.md`
- `03-skills-fs-repository.md`

## User stories addressed

- 45 (read/write/edit/bash/fetch/glob)
- 46 (load skill on demand)
