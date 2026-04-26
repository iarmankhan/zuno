-- Workspace + working-copy + memory tables for M2 #21.
-- Foreign keys to organizations(id) / users(id) / repos(id) are deferred
-- until the Better Auth + GitHub App tables land in M2 #27 / #28; columns
-- carry the uuid type without an FK constraint for now and will be
-- ALTER-TABLE'd to add the FK in a follow-up migration.

CREATE TABLE "workspaces" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid NOT NULL,
  "repo_id" uuid NOT NULL,
  "sandbox_kind" text NOT NULL,
  "sandbox_ref" text NOT NULL,
  "base_snapshot" text,
  "status" text NOT NULL,
  "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspaces_org_repo" ON "workspaces" ("org_id","repo_id");
--> statement-breakpoint
CREATE TABLE "working_copies" (
  "id" uuid PRIMARY KEY NOT NULL,
  "workspace_id" uuid NOT NULL,
  "session_id" uuid NOT NULL,
  "sandbox_ref" text NOT NULL,
  "branch_name" text NOT NULL,
  "status" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "destroyed_at" timestamp with time zone,
  CONSTRAINT "working_copies_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "idx_working_copies_session" ON "working_copies" ("session_id");
--> statement-breakpoint
CREATE TABLE "user_memory_entries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "content" text NOT NULL,
  "char_count" integer NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_user_memory_user" ON "user_memory_entries" ("org_id","user_id");
--> statement-breakpoint
CREATE TABLE "org_memory_entries" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid NOT NULL,
  "content" text NOT NULL,
  "char_count" integer NOT NULL,
  "source" text NOT NULL,
  "created_by_user_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "idx_org_memory_org" ON "org_memory_entries" ("org_id");
--> statement-breakpoint
CREATE TABLE "org_memory_drafts" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid NOT NULL,
  "draft_kind" text NOT NULL,
  "proposed_content" text NOT NULL,
  "source_session_id" uuid,
  "status" text NOT NULL,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "promoted_to_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "org_memory_drafts_session_fk" FOREIGN KEY ("source_session_id") REFERENCES "agent_sessions"("id") ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX "idx_drafts_org_status" ON "org_memory_drafts" ("org_id","status");
