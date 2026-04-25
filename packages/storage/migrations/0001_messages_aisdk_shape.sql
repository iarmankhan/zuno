-- Migrate messages to AI SDK UIMessage shape so storage = render shape.
-- Drops the old `content` jsonb (mixed text/image/tool_call/tool_result parts)
-- and replaces it with `parts` (UIMessagePart[]) plus `attachments` (Attachment[])
-- and `updated_at` (for tool-invocation 'call' → 'result' transitions).
-- Role values move from ('system','user','assistant','tool') to AI SDK's
-- ('system','user','assistant','data') — tool messages now express via
-- tool-invocation parts inside an assistant message.

ALTER TABLE "messages" DROP COLUMN "content";
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "parts" jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "parts" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "attachments" jsonb;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
