-- Better Auth FK alignment.
--
-- Migration 0003 created Better Auth's tables with `text` primary keys
-- (the CLI's default). Our domain tables (agent_sessions, workspaces, etc.)
-- use `uuid` columns and historically carried no FK constraint to the
-- (then non-existent) auth tables. Now that BA's tables exist + we
-- generate UUIDs for BA ids via `advanced.database.generateId`, align the
-- column types and add the deferred FKs.
--
-- This migration is non-destructive on a fresh install (no rows yet).
-- Re-running against a populated database would require data migration;
-- for M2 we deploy fresh from this point.

-- 1. Drop BA's intra-schema FK constraints so we can change column types.
ALTER TABLE "session" DROP CONSTRAINT "session_userId_fkey";
--> statement-breakpoint
ALTER TABLE "account" DROP CONSTRAINT "account_userId_fkey";
--> statement-breakpoint
ALTER TABLE "member" DROP CONSTRAINT "member_organizationId_fkey";
--> statement-breakpoint
ALTER TABLE "member" DROP CONSTRAINT "member_userId_fkey";
--> statement-breakpoint
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_organizationId_fkey";
--> statement-breakpoint
ALTER TABLE "invitation" DROP CONSTRAINT "invitation_inviterId_fkey";
--> statement-breakpoint
ALTER TABLE "apikey" DROP CONSTRAINT "apikey_userId_fkey";

-- 2. Convert BA primary keys + FK columns to uuid.
--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "userId" TYPE uuid USING "userId"::uuid;
--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "session" ALTER COLUMN "activeOrganizationId" TYPE uuid USING "activeOrganizationId"::uuid;
--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "userId" TYPE uuid USING "userId"::uuid;
--> statement-breakpoint
ALTER TABLE "account" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "verification" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "organization" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "userId" TYPE uuid USING "userId"::uuid;
--> statement-breakpoint
ALTER TABLE "member" ALTER COLUMN "organizationId" TYPE uuid USING "organizationId"::uuid;
--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "organizationId" TYPE uuid USING "organizationId"::uuid;
--> statement-breakpoint
ALTER TABLE "invitation" ALTER COLUMN "inviterId" TYPE uuid USING "inviterId"::uuid;
--> statement-breakpoint
ALTER TABLE "apikey" ALTER COLUMN "id" TYPE uuid USING "id"::uuid;
--> statement-breakpoint
ALTER TABLE "apikey" ALTER COLUMN "userId" TYPE uuid USING "userId"::uuid;

-- 3. Recreate BA's intra-schema FK constraints.
--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviterId_fkey"
  FOREIGN KEY ("inviterId") REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "apikey" ADD CONSTRAINT "apikey_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE;

-- 4. Seed the dev sentinels (DEV_USER_ID / DEV_ORG_ID) referenced by
--    @zuno/auth's dev-bypass path. Idempotent — INSERT ... ON CONFLICT.
--    The dev-bypass identity in tests + local dev refers to these rows;
--    without them the new FK constraints would block dev-mode session
--    creation. UUIDs match the constants exported from @zuno/auth.
--> statement-breakpoint
INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
  VALUES (
    '00000000-0000-7000-8000-000000000001',
    'Dev User',
    'dev@zuno.local',
    true,
    now(),
    now()
  )
  ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "organization" ("id", "name", "slug", "createdAt")
  VALUES (
    '00000000-0000-7000-8000-000000000002',
    'Dev Org',
    'dev-org',
    now()
  )
  ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt")
  VALUES (
    '00000000-0000-7000-8000-000000000004',
    '00000000-0000-7000-8000-000000000002',
    '00000000-0000-7000-8000-000000000001',
    'owner',
    now()
  )
  ON CONFLICT ("id") DO NOTHING;

-- 5. Add deferred FK constraints from domain tables to BA tables.
--> statement-breakpoint
ALTER TABLE "agent_sessions"
  ADD CONSTRAINT "agent_sessions_org_id_fk"
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "workspaces"
  ADD CONSTRAINT "workspaces_org_id_fk"
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "user_memory_entries"
  ADD CONSTRAINT "user_memory_entries_org_id_fk"
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "user_memory_entries"
  ADD CONSTRAINT "user_memory_entries_user_id_fk"
  FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "org_memory_entries"
  ADD CONSTRAINT "org_memory_entries_org_id_fk"
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "org_memory_drafts"
  ADD CONSTRAINT "org_memory_drafts_org_id_fk"
  FOREIGN KEY ("org_id") REFERENCES "organization"("id") ON DELETE CASCADE;
