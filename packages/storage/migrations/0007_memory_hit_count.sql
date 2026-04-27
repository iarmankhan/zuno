-- Memory entries gain a `hit_count` column so the eviction policy
-- (#29 — "evict the lowest-fitness entry by hit-count") has the data
-- it needs. Defaults to 0; incremented when the memory provider's
-- `read` tool surfaces an entry to the agent.
--
-- Eviction itself is a follow-up (M2 ships refuse-when-over). The
-- column is added now so the data exists from the start; backfilling
-- a populated table later would be a no-op since "no hits recorded"
-- maps cleanly to 0.

ALTER TABLE "user_memory_entries"
  ADD COLUMN IF NOT EXISTS "hit_count" integer NOT NULL DEFAULT 0;

ALTER TABLE "org_memory_entries"
  ADD COLUMN IF NOT EXISTS "hit_count" integer NOT NULL DEFAULT 0;
