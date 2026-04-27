-- Maps chat-platform threads (Slack thread_ts, Teams reply chain id, Discord
-- thread id, etc.) to agent sessions so the chat-bot can route inbound
-- replies into the right run + render outbound events back into the right
-- thread. Per #32 acceptance criterion 3.
--
-- A given (platform, thread_id) maps to AT MOST ONE session at a time —
-- subsequent mappings overwrite (a thread can be reused across sessions if
-- the prior one ended). The adapter stores anything threadId-shaped as
-- text so we don't bind to one platform's id format.

CREATE TABLE IF NOT EXISTS "chat_thread_session_map" (
  "platform"   text NOT NULL,
  "thread_id"  text NOT NULL,
  "session_id" uuid NOT NULL REFERENCES "agent_sessions"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("platform", "thread_id")
);

CREATE INDEX IF NOT EXISTS "idx_chat_thread_session_map_session"
  ON "chat_thread_session_map" ("session_id");
