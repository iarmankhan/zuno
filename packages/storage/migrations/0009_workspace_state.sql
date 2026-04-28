-- Sandbox workspace lifecycle state machine (#50).
--
-- agent_sessions gains three fields:
--   workspace_state    : the sandbox's lifecycle state per Pattern A
--   last_activity_at   : drives the janitor's idle-threshold transitions
--   archive_ref        : opaque vendor-side handle (Daytona archive id /
--                         E2B object key / Docker image tag, …) — only
--                         meaningful to the sandbox impl that wrote it.
--
-- Existing rows are pre-migration sessions whose working copies were
-- already torn down by the destroy-on-completed flow. Mark them
-- 'destroyed' so the new state-machine code paths don't try to use a
-- working_copy_id that points at nothing.

ALTER TABLE "agent_sessions"
  ADD COLUMN "workspace_state" text NOT NULL DEFAULT 'none',
  ADD COLUMN "last_activity_at" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "archive_ref" text;

ALTER TABLE "agent_sessions"
  ADD CONSTRAINT "agent_sessions_workspace_state_check"
    CHECK ("workspace_state" IN ('none','active','idle','paused','archived','destroyed'));

-- Backfill: any pre-migration row that already had a working_copy_id
-- attached at completion time is now stale (destroy-on-completed already
-- ran). Migrate to 'destroyed' so the lifecycle state matches reality.
UPDATE "agent_sessions"
   SET "workspace_state" = 'destroyed'
 WHERE "working_copy_id" IS NOT NULL
   AND ("state"->>'kind') IN ('completed','failed');

-- Janitor lookup index: scoped to the three states it actually polls so
-- the partial index stays compact even on a large agent_sessions table.
CREATE INDEX IF NOT EXISTS "idx_agent_sessions_workspace_state_activity"
  ON "agent_sessions" ("workspace_state", "last_activity_at")
  WHERE "workspace_state" IN ('idle','paused','archived');
