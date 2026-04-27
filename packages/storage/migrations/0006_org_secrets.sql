-- Org-level secret store. Per #47: the harness doesn't know what these
-- secrets are for. They're opaque env vars the agent receives in its
-- sandbox container. AES-256-GCM at rest; key from
-- ZUNO_SECRET_ENCRYPTION_KEY at gateway boot.
--
-- name validation (POSIX env-var-ish) is enforced at the boundary in Zod,
-- not by a CHECK constraint — keeps the validation message close to the
-- API surface.

CREATE TABLE "org_secrets" (
  "org_id"          uuid NOT NULL REFERENCES "organization"("id") ON DELETE CASCADE,
  "name"            text NOT NULL,
  "value_encrypted" bytea NOT NULL,
  "created_at"      timestamptz NOT NULL DEFAULT now(),
  "created_by"      uuid NOT NULL REFERENCES "user"("id"),
  "updated_at"      timestamptz NOT NULL DEFAULT now(),
  "deleted_at"      timestamptz,
  PRIMARY KEY ("org_id", "name")
);
--> statement-breakpoint
CREATE INDEX "idx_org_secrets_active" ON "org_secrets" ("org_id") WHERE "deleted_at" IS NULL;
