-- Walk-back: workspaces are no longer repo-bound. The harness doesn't know
-- what git is — see issues/22 (rewritten) + issues/47 (org-secrets).
-- Workspaces become per-org sandbox-vendor records keyed on (org_id,
-- sandbox_kind); cloning is now a `bash` operation the agent runs against
-- the empty `/workspace` of each fresh container. `repo_id` becomes
-- nullable for back-compat (no rows yet on first deploy); a future M3
-- cleanup can drop the column entirely.

ALTER TABLE "workspaces" ALTER COLUMN "repo_id" DROP NOT NULL;
--> statement-breakpoint
DROP INDEX "uq_workspaces_org_repo";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_workspaces_org_kind" ON "workspaces" ("org_id","sandbox_kind") WHERE "deleted_at" IS NULL;
