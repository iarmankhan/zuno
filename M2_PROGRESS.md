# M2 Progress

Append-only log of M2 ticket completion as Claude Code executes `M2_BREAKDOWN.md` autonomously. Mirror of `M1_PROGRESS.md` format.

---

## Pre-execution

- HEAD `b1a8ed2` (M2 breakdown committed).
- `pnpm typecheck && pnpm lint && pnpm test && pnpm loc-budget` green at HEAD.
- 164 tests across 8 packages.
- Wave 1 (no inter-deps): #21, #25, #38, #39, #40. #25 needs vendor accounts (PoC ticket — can't be auto-executed).
- Wave 1 starting order: #21 (foundation; strict blocker for everything downstream) → #38 + #39 + #40 (provider factories; smoke tests gated).

---

## #21 — storage: workspaces + working copies + memory tables

- **SHAs:** 38206b1
- **Status:** done
- **Summary:** All 11 M1-stubbed methods implemented (`upsertWorkspace`, `getWorkspace`, `createWorkingCopy`, `destroyWorkingCopy`, `listOrgMemory`, `listUserMemory`, `appendMemory`, `removeMemory`, `appendMemoryDraft`, `listMemoryDrafts`, `promoteMemoryDraft`) plus schema (5 new tables), hand-crafted migration `0002_workspaces_and_memory.sql`, sibling mappers module `workspace-memory-mappers.ts`, and 14-spec conformance suite (`workspaces-memory.ts`). Storage conformance now runs 49 specs total. 178 tests across 8 packages.
- **Flags for review:**
  - **FKs to `organizations(id)`/`users(id)`/`repos(id)` are NOT yet enforced** — the migration creates the columns as raw `uuid` because the Better Auth + GitHub App tables (#27, #28) don't exist yet. A follow-up `ALTER TABLE` migration after #27/#28 lands will add the constraints.
  - **`MemoryEntry.userId: UserId | null` is the discriminator** but the underlying tables are split (`user_memory_entries` vs `org_memory_entries`). `removeMemory` tries user first then org since the brand helper doesn't carry a discriminator. Acceptable in M2; revisit if cross-table id collision becomes a real concern.
  - **`promoteMemoryDraft` is NOT wrapped in a transaction at the public-API level.** Each call runs SELECT FOR UPDATE → INSERT → UPDATE on the executor it received. When called via `Storage.transaction(...)`, the rows lock under the outer tx; called pool-level, they're separate statements. Re-promote fails (status='approved' filter) so race-on-promote isn't a correctness issue, but a single dropped INSERT after a successful SELECT FOR UPDATE could leave a draft stuck pending. Documented; tighten in M3 if needed.
  - **Workspace soft-delete** (`deleted_at`) is in the schema but no public method exposes it. Reserved for the GitHub-App retire flow in #28.

---
