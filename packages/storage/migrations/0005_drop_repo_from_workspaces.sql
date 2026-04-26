-- Walk-back follow-up: workspaces are no longer repo-bound. The harness
-- doesn't know what git is — see issues/22 (rewritten) + issues/47
-- (org-secrets). Drop the column outright; we're pre-v1 with no rows
-- to preserve. The new keying is (org_id, sandbox_kind).

DROP INDEX "uq_workspaces_org_repo";
--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN "repo_id";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspaces_org_kind" ON "workspaces" ("org_id","sandbox_kind") WHERE "deleted_at" IS NULL;
