// apps/chat-bot — Slack surface for Zuno.
//
// First slice ships the wiring + the inbound message path:
//   1. Slack webhook → Vercel Chat SDK → onNewMention / subscribed handler
//   2. New thread → POST /agent/runs → chat_thread_session_map
//   3. Reply in thread → POST /agent/runs/:id/messages
//   4. Background per-thread bridge subscribes to Storage events and
//      posts back to the thread via @zuno-ai/chat-bot-glue
//
// Real Slack workspace credentials don't ship with the repo; the smoke
// test path is gated behind a future RUN_REAL_SLACK=1 env flag (mirror
// of the Daytona vendor gate). The wiring below is verified to type-check
// + boot; the actual hello-world round-trip lands when Slack creds are in
// hand.

import { serve } from '@hono/node-server';
import { Chat, type Adapter, type Message as ChatMessage, type Thread as ChatThread } from 'chat';
import { createSlackAdapter } from '@chat-adapter/slack';
import { Hono } from 'hono';
import { createPostgresStorage } from '@zuno-ai/storage';
import {
  bridgeAgentEventsToThread,
  type ChatBotVerbosity,
  type ThreadPost,
} from '@zuno-ai/chat-bot-glue';
import { sessionId as brandSessionId } from '@zuno-ai/shared';
import { loadEnv } from './env.js';
import { GatewayClient } from './gateway-client.js';
import { createInMemoryStateAdapter } from './state-adapter.js';
import { stripLeadingMentions } from './strip-mentions.js';
import {
  addWorkingReaction,
  clearWorkingIndicator,
  InMemoryWorkingIndicatorStore,
  markWorkingIndicator,
  rememberWorkingIndicator,
  removeWorkingReaction,
} from './working-indicators.js';

const env = loadEnv();

const storage = createPostgresStorage({
  connectionString: env.DATABASE_URL,
  ...(env.ZUNO_SECRET_ENCRYPTION_KEY !== undefined
    ? { secretEncryptionKey: env.ZUNO_SECRET_ENCRYPTION_KEY }
    : {}),
});

const gateway = new GatewayClient({
  baseUrl: env.GATEWAY_URL,
  serviceAccountToken: env.GATEWAY_SERVICE_ACCOUNT_TOKEN,
});

const slack = createSlackAdapter({
  botToken: env.SLACK_BOT_TOKEN,
  signingSecret: env.SLACK_SIGNING_SECRET,
  ...(env.SLACK_CLIENT_ID !== undefined ? { clientId: env.SLACK_CLIENT_ID } : {}),
  ...(env.SLACK_CLIENT_SECRET !== undefined ? { clientSecret: env.SLACK_CLIENT_SECRET } : {}),
});

const chat = new Chat({
  adapters: { slack },
  state: createInMemoryStateAdapter(),
  userName: 'zuno',
  // Hours-long sessions: the Chat SDK's default dedupeTtlMs is too short
  // for our run lifetime; lift to 6h so retries from Slack on long-tail
  // events don't double-process.
  dedupeTtlMs: 6 * 60 * 60 * 1000,
});
const workingIndicators = new InMemoryWorkingIndicatorStore();

// Inbound: first @-mention in a channel = new run.
chat.onNewMention(async (thread, message) => {
  if (message.author.isMe) return; // never act on the bot's own messages
  await startFreshRun(thread, message, stripLeadingMentions(message.text));
});

// Inbound: reply in an already-mapped thread.
//
// Three paths:
//   - Bot's own message → ignore (we'd loop on our own posts otherwise).
//   - Mapped thread → POST /agent/runs/:id/messages (continue the run).
//   - Unmapped thread (race / map cleared / DM-without-prior-mention) →
//     fall through to the new-run flow. Better than a confusing
//     "couldn't find a session" reply when the user clearly wants the
//     bot to do something.
chat.onSubscribedMessage(async (thread, message) => {
  if (message.author.isMe) return;
  const promptText = stripLeadingMentions(message.text);
  if (promptText.length === 0) return;

  const lookup = await storage.getSessionForThread('slack', thread.id);
  if (lookup.isOk()) {
    await markWorkingIndicator({
      store: workingIndicators,
      thread,
      message,
      sessionId: String(lookup.value),
      emoji: env.CHAT_BOT_WORKING_REACTION,
      logger: console,
    });
    try {
      await gateway.appendMessage({ sessionId: String(lookup.value), content: promptText });
      startBridge(thread, brandSessionId(lookup.value), env.CHAT_BOT_VERBOSITY);
    } catch (e) {
      await clearWorkingIndicator({
        store: workingIndicators,
        thread,
        sessionId: String(lookup.value),
        logger: console,
      });
      await thread.post(`Failed to deliver follow-up: ${stringifyError(e)}`);
    }
    return;
  }
  // Map missing — start a fresh run, reuse the thread.
  await startFreshRun(thread, message, promptText);
});

async function startFreshRun(thread: SlackThread, message: ChatMessage, rawText: string): Promise<void> {
  const promptText = rawText.trim();
  if (promptText.length === 0) {
    await thread.post('Got an empty mention. Send a task prompt as the message body.');
    return;
  }
  const reactionAdded = await addWorkingReaction({
    thread,
    message,
    emoji: env.CHAT_BOT_WORKING_REACTION,
    logger: console,
  });
  let created;
  try {
    created = await gateway.createRun({ prompt: promptText });
    if (reactionAdded) {
      rememberWorkingIndicator({
        store: workingIndicators,
        threadId: thread.id,
        sessionId: created.sessionId,
        messageId: message.id,
        emoji: env.CHAT_BOT_WORKING_REACTION,
      });
    } else {
      await markWorkingIndicator({
        store: workingIndicators,
        thread,
        message,
        sessionId: created.sessionId,
        emoji: env.CHAT_BOT_WORKING_REACTION,
        logger: console,
      });
    }
  } catch (e) {
    if (reactionAdded) {
      await removeWorkingReaction({
        thread,
        message,
        emoji: env.CHAT_BOT_WORKING_REACTION,
        logger: console,
      });
    }
    await thread.post(`Failed to start run: ${stringifyError(e)}`);
    return;
  }
  const map = await storage.mapThread({
    platform: 'slack',
    threadId: thread.id,
    sessionId: brandSessionId(created.sessionId),
  });
  if (!map.isOk()) {
    await clearWorkingIndicator({
      store: workingIndicators,
      thread,
      sessionId: created.sessionId,
      logger: console,
    });
    await thread.post(`Failed to map thread → session: ${JSON.stringify(map.error)}`);
    return;
  }
  await thread.subscribe();
  startBridge(thread, brandSessionId(created.sessionId), env.CHAT_BOT_VERBOSITY);
}

// Bar-chart formatter for plan progress. `checkboxesTotal === 0` ships
// a no-bar message — the agent occasionally emits a plan with a single
// stub checkbox and divides-by-zero would render as "NaN/NaN". Output
// shape: `📋 docs/plan.md — 3/8 done █████░░░░░░░░░░`.
function formatPlanProgress(post: {
  readonly planPath: string;
  readonly checkboxesDone: number;
  readonly checkboxesTotal: number;
}): string {
  const total = Math.max(0, post.checkboxesTotal);
  const done = Math.max(0, Math.min(post.checkboxesDone, total));
  const width = 15;
  const filled = total === 0 ? 0 : Math.round((done / total) * width);
  const bar = total === 0 ? '' : ` ${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
  return `📋 ${post.planPath} — ${String(done)}/${String(total)} done${bar}`;
}

function stringifyError(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === 'string') return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

// One bridge per (sessionId × thread). The bridge subscribes to
// Storage.subscribeEvents and posts each rendered ThreadPost via the
// caller's poster. Crashes don't propagate — the bridge logs and exits;
// a future watchdog can restart it with `after` set to the last seen
// sequence.
const liveBridges = new Set<string>();

function startBridge(
  thread: SlackThread,
  sessionIdValue: ReturnType<typeof brandSessionId>,
  verbosity: ChatBotVerbosity,
): void {
  const threadId = thread.id;
  const key = `slack:${threadId}:${String(sessionIdValue)}`;
  if (liveBridges.has(key)) return;
  liveBridges.add(key);
  void (async () => {
    // Fire the typing dot before the first event lands — keeps the
    // user from seeing dead air while the agent boots its first turn.
    try {
      await threadPostToSlack(thread, { kind: 'typing' });
    } catch {
      /* indicator failure is harmless; bridging continues */
    }
    try {
      await bridgeAgentEventsToThread({
        storage,
        sessionId: sessionIdValue,
        verbosity,
        post: (post) => threadPostToSlack(thread, post),
        onEventProcessed: async (row) => {
          if (row.event.kind !== 'agent.run.completed' && row.event.kind !== 'agent.run.failed') return;
          await clearWorkingIndicator({
            store: workingIndicators,
            thread,
            sessionId: String(sessionIdValue),
            logger: console,
          });
        },
        logger: {
          warn: (m) => {
            console.warn(`[bridge ${key}]`, m);
          },
        },
      });
    } catch (e) {
      console.error(`[bridge ${key}] crashed:`, e);
    } finally {
      liveBridges.delete(key);
    }
  })();
}

type SlackThread = ChatThread & {
  readonly id: string;
  readonly adapter?: Adapter;
};

interface ThreadLike {
  post(message: string): Promise<unknown>;
  startTyping(status?: string): Promise<void>;
}

async function threadPostToSlack(thread: ThreadLike, post: ThreadPost): Promise<void> {
  switch (post.kind) {
    case 'text':
      await thread.post(post.text);
      return;
    case 'tool_called':
      // Per the M2 thread-progress design, only `bash` calls render —
      // other tools (read/write/edit/glob/fetch) are too chatty. The
      // glue package gates this; just render whatever lands here.
      await thread.post(`> ${post.argsSummary}`);
      return;
    case 'tool_completed':
      await thread.post(`🛠 ${post.tool}: ${post.status === 'ok' ? '✓' : '✗'} ${post.summary}`);
      return;
    case 'plan_card':
      // Text bar-chart fallback — picked over JSX cards for this slice
      // per the M2 dogfooding plan. Real Block Kit cards (`<Card>` +
      // `<Fields>` + `<CardLink>` from the Chat SDK's JSX runtime) are
      // a follow-up: they need `jsxImportSource: "chat"` in tsconfig,
      // which is a build-config delta we want to land in isolation
      // rather than mixed with the dogfooding scaffold.
      await thread.post(formatPlanProgress(post));
      return;
    case 'typing':
      // Slack auto-clears the typing indicator after ~10s; the bridge
      // re-asserts on every agent.turn.started so the dot stays visible
      // while the bot is working. No "stop typing" call — let it lapse
      // on idle. Don't pass a status string: Chat SDK posts it as a
      // visible message in addition to the native indicator (Slack
      // shows "Zuno is typing…" natively).
      await thread.startTyping();
      return;
    case 'run_failed':
      await thread.post(`❌ ${post.userMessage}`);
      return;
  }
}

// HTTP surface — Slack's events API is a webhook, so the chat-bot is
// itself an HTTP service. Hono mirrors the api-gateway's choice; the
// `/slack/events` route hands the raw request to the Chat SDK's webhook
// handler.
const app = new Hono();
app.get('/healthz', (c) => c.json({ ok: true }));
app.on(['POST'], '/slack/events', async (c) => {
  const res = await chat.webhooks.slack(c.req.raw);
  return res;
});

const server = serve({ fetch: app.fetch, port: env.PORT });
console.warn(
  `zuno chat-bot listening on :${String(env.PORT)} | configured org=${env.CHAT_BOT_DEFAULT_ORG_ID} | gateway=${env.GATEWAY_URL}`,
);

const shutdown = async (sig: string): Promise<void> => {
  console.warn(`zuno chat-bot received ${sig}; shutting down…`);
  server.close();
  await storage.close();
  process.exit(0);
};
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
