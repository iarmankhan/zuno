# Memory Layer 2a: org curated memory (admin-written, always-loaded)

**Type:** BLOCKED

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

The org-curated memory channel that always lands in the system prompt for every session in the org. Builds on #29's frozen-snapshot machinery — same `<memory-context>` block, same eviction discipline, but writes scoped to `(orgId, userId=null)` and authoritative.

Per TECH_SPEC §M2 "Memory Layer 2a (org curated): admin-written entries, always-loaded":

- **Write path.** A `POST /memory/org` route on the api-gateway accepts `{ content }` from any actor whose Better Auth role resolves to `org_admin` (per #27). Persisted to `org_memory` with `source = 'admin'`.
- **List/edit path.** `GET /memory/org`, `DELETE /memory/org/:id`. Audit fields (`createdBy`, `updatedAt`) populated from the request actor.
- **Always-loaded.** The `MemoryProvider`'s system-prompt block prepends ALL org memory entries (within budget) ahead of user-memory entries. Per-session frozen snapshot still applies.
- **Layer 2b drafts queue is OUT of scope** (M3 per TECH_SPEC). But `appendMemoryDraft` was implemented in #21; this ticket does NOT build the promotion review UI — that's M3.

See TECH_SPEC §M2 ("Memory Layer 2a"), §3.3 (`MemoryProvider`), §3.1 (`Storage.appendMemory` + `removeMemory`).

## Acceptance criteria

- [ ] api-gateway routes: `POST /memory/org`, `GET /memory/org`, `DELETE /memory/org/:id`. Non-admin actors get 403.
- [ ] `MemoryProvider.buildSystemPromptBlock(scope)` includes org entries before user entries within the char budget.
- [ ] Audit columns `created_by`, `updated_at` are populated and queryable.
- [ ] Integration test: admin posts an entry "Always use kebab-case for filenames"; a session in the same org sees it in the rendered system prompt.
- [ ] Removal test: admin deletes an entry; the next session's snapshot reflects the removal.
- [ ] Char-budget evictions prefer user-memory entries before org entries (org is authoritative).

## Blocked by

- `29-memory-layer-1-user.md`

## User stories addressed

- 23 (org admin defines always-loaded org rules)
- 26 (audit who edited org memory)
- 44 (codebase memory compounds over time)
