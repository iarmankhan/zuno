/**
 * `@zuno-ai/sdk` — embed Zuno in a Node app.
 *
 * The high-level `createZuno(config)` factory wires the underlying
 * packages (`@zuno-ai/agent-loop`, `@zuno-ai/storage`, `@zuno-ai/sandbox-*`,
 * `@zuno-ai/memory`, `@zuno-ai/skills`, `@zuno-ai/ai-sdk-stream`) into a single
 * `ZunoClient` with a small, stable surface.
 *
 * Hello-world (zero infra):
 *   const zuno = await createZuno({ model: anthropic('claude-...') });
 *   const reply = await zuno.chat('Read README.md and summarize it.');
 *
 * Power users should drop down to the sub-path exports
 * (`@zuno-ai/sdk/agent-loop`, `@zuno-ai/sdk/storage`, …) when they need
 * finer-grained control. See `packages/sdk/README.md` for a worked
 * quick-start.
 */

import type { LanguageModel, UIMessageChunk } from 'ai';
import {
  createAgentLoop,
  type AgentLoop,
  type AgentLoopDeps,
  type RunTurnInput,
  type RunTurnOutput,
  type TurnError,
} from '@zuno-ai/agent-loop';
import { eventsToChunks } from '@zuno-ai/ai-sdk-stream';
import { createBuiltinMemory, type BuiltinMemoryConfig } from '@zuno-ai/memory';
import type { MemoryProvider } from '@zuno-ai/memory/interface';
import type { Sandbox } from '@zuno-ai/sandbox/interface';
import { createDaytonaSandbox, type DaytonaSandboxConfig } from '@zuno-ai/sandbox-daytona';
import {
  createDirectSystemSandbox,
  type DirectSystemSandboxConfig,
} from '@zuno-ai/sandbox-direct-system';
import {
  createDockerSandbox,
  type DockerSandboxConfig,
} from '@zuno-ai/sandbox-local-docker';
import {
  createFsSkillRepository,
  createNoopSkillRepository,
  type FsSkillRepositoryConfig,
} from '@zuno-ai/skills';
import type { SkillRepository } from '@zuno-ai/skills/interface';
import {
  applyMigrations,
  createMemoryStorage,
  createPostgresStorage,
  type PostgresStorageConfig,
} from '@zuno-ai/storage';
import type { EventRow, Session, Storage, StorageError } from '@zuno-ai/storage/interface';
import {
  newId,
  orgId as orgIdBrand,
  userId as userIdBrand,
  type EventSequence,
  type OrgId,
  type SessionId,
  type Tool,
  type UserId,
} from '@zuno-ai/shared';
import type { Result } from 'neverthrow';

export interface ZunoConfig {
  /**
   * Postgres connection. **Omit for an in-memory storage backend** —
   * single-process, no persistence, ideal for hello-world / dev / tests.
   * Pass a `connectionString` to persist sessions to a real Postgres.
   * The SDK runs migrations on first startup when `runMigrations` is
   * `true` (default `false`); otherwise the host is responsible for
   * calling `applyMigrations` separately.
   */
  readonly database?: Pick<
    PostgresStorageConfig,
    'connectionString' | 'poolSize' | 'secretEncryptionKey' | 'schema'
  > & {
    /**
     * Run `applyMigrations` on `createZuno`. Defaults to `false` — most
     * production deployments run migrations out-of-band. Set to `true`
     * for one-shot scripts or local dev.
     */
    readonly runMigrations?: boolean;
  };
  /**
   * Resolved AI SDK v6 `LanguageModel` instance. Pass the result of
   * `gateway('openai/gpt-5')`, `anthropic('claude-...')`, etc. — the
   * SDK does not bundle any provider so consumers wire only what they
   * use.
   */
  readonly model: LanguageModel;
  /**
   * Sandbox config — picks one of the three built-in implementations.
   * Defaults to `direct-system` (current process, sandboxed to
   * `process.cwd()`), the safest choice for in-process embedding.
   */
  readonly sandbox?:
    | ({ readonly kind: 'direct-system' } & DirectSystemSandboxConfig)
    | ({ readonly kind: 'local-docker' } & DockerSandboxConfig)
    | ({ readonly kind: 'daytona' } & DaytonaSandboxConfig);
  /**
   * Skill repository config. `'filesystem'` walks an org/user/repo skill
   * tree; `'noop'` returns no skills; `'custom'` accepts a pre-built
   * repository instance. Defaults to `'noop'` so an embedded caller
   * with no skill assets just works.
   */
  readonly skills?:
    | ({ readonly kind: 'filesystem' } & FsSkillRepositoryConfig)
    | { readonly kind: 'noop' }
    | { readonly kind: 'custom'; readonly provider: SkillRepository };
  /**
   * Memory provider config. `'builtin'` wires the storage-backed memory
   * provider; `'custom'` accepts a pre-built provider. Defaults to
   * `'builtin'`.
   */
  readonly memory?:
    | ({ readonly kind: 'builtin' } & BuiltinMemoryConfig)
    | { readonly kind: 'custom'; readonly provider: MemoryProvider };
  /**
   * Optional task-specific system prompt. Defaults to the bundled
   * general-purpose Zuno system prompt.
   */
  readonly systemPrompt?: string;
  /** Caller-supplied tools appended after the built-in + memory tool union. */
  readonly extraTools?: readonly Tool[];
  /** When set, restricts the registered built-in tools to these names. */
  readonly builtinAllowList?: readonly string[];
  /** Optional override for `AgentLoopDeps.sandboxEnvPolicy`. */
  readonly sandboxEnvPolicy?: AgentLoopDeps['sandboxEnvPolicy'];
  /** Optional override for `AgentLoopDeps.hostEnv`. */
  readonly hostEnv?: AgentLoopDeps['hostEnv'];
}

export interface StreamChatTurnInput {
  readonly sessionId: SessionId;
  /** Replay events from `sequence > after`. Use the last seen sequence on reconnect. */
  readonly after?: EventSequence;
}

export interface ZunoClient {
  /**
   * One-shot conversational call. Auto-creates an anonymous session on
   * the first invocation and reuses it for subsequent calls so a
   * follow-up `chat()` continues the thread. Call `reset()` to start a
   * fresh thread. Returns the concatenated text of the assistant's reply.
   */
  chat(prompt: string): Promise<string>;
  /**
   * Streaming variant of `chat`. Returns an AI SDK v6
   * `ReadableStream<UIMessageChunk>` you can pipe straight into
   * `useChat`, `readUIMessageStream`, or AI Elements. Same auto-session
   * behavior as `chat()`.
   */
  stream(prompt: string): Promise<ReadableStream<UIMessageChunk>>;
  /** Clear the cached default session so the next `chat()`/`stream()` starts fresh. */
  reset(): void;
  /**
   * Run one agent turn synchronously against a specific session. Use
   * this when you manage sessions explicitly (multi-thread / multi-user
   * apps); for the simple case use `chat()`.
   */
  runTurn(input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>>;
  /**
   * Open a v6 UIMessage stream over a session's event log. Returned
   * `ReadableStream<UIMessageChunk>` can be piped into v6 consumers
   * (`useChat`, `readUIMessageStream`, AI Elements).
   */
  streamChatTurn(input: StreamChatTurnInput): ReadableStream<UIMessageChunk>;
  /**
   * Subscribe to the typed `AgentEvent` log for a session. Use this for
   * in-process observability / overlay layers; for browser consumption
   * use `streamChatTurn`.
   */
  subscribeEvents(sessionId: SessionId, after?: EventSequence): AsyncIterable<EventRow>;
  /** Direct passthrough to `Storage.createSession`. */
  createSession(input: Parameters<Storage['createSession']>[0]): Promise<Result<Session, StorageError>>;
  /** Default anonymous org/user used by `chat()` / `stream()`. */
  readonly defaults: { readonly orgId: OrgId; readonly userId: UserId };
  /** Underlying storage instance — escape hatch for callers that need it. */
  readonly storage: Storage;
  /** Underlying agent loop — escape hatch for callers that need it. */
  readonly agentLoop: AgentLoop;
  /** Tear down pools and any sandbox-side connections. Idempotent. */
  shutdown(): Promise<void>;
}

export async function createZuno(config: ZunoConfig): Promise<ZunoClient> {
  const storage = config.database !== undefined
    ? createPostgresStorage({
        connectionString: config.database.connectionString,
        ...(config.database.schema !== undefined ? { schema: config.database.schema } : {}),
        ...(config.database.poolSize !== undefined ? { poolSize: config.database.poolSize } : {}),
        ...(config.database.secretEncryptionKey !== undefined
          ? { secretEncryptionKey: config.database.secretEncryptionKey }
          : {}),
      })
    : createMemoryStorage();

  if (config.database?.runMigrations === true) {
    await applyMigrations({
      connectionString: config.database.connectionString,
      ...(config.database.schema !== undefined ? { schema: config.database.schema } : {}),
    });
  }

  const sandbox = resolveSandbox(config.sandbox);
  const memory = resolveMemory(config.memory, storage);
  const skills = resolveSkills(config.skills);

  const agentLoop = createAgentLoop({
    storage,
    sandbox,
    memory,
    skills,
    model: config.model,
    ...(config.systemPrompt !== undefined ? { systemPrompt: config.systemPrompt } : {}),
    ...(config.extraTools !== undefined ? { extraTools: config.extraTools } : {}),
    ...(config.builtinAllowList !== undefined ? { builtinAllowList: config.builtinAllowList } : {}),
    ...(config.sandboxEnvPolicy !== undefined ? { sandboxEnvPolicy: config.sandboxEnvPolicy } : {}),
    ...(config.hostEnv !== undefined ? { hostEnv: config.hostEnv } : {}),
  });

  const defaults = {
    orgId: orgIdBrand(newId()),
    userId: userIdBrand(newId()),
  } as const;

  let defaultSessionId: SessionId | null = null;

  async function getOrCreateDefaultSession(): Promise<SessionId> {
    if (defaultSessionId !== null) return defaultSessionId;
    const r = await storage.createSession({
      orgId: defaults.orgId,
      actor: { kind: 'user', userId: defaults.userId },
    });
    if (!r.isOk()) {
      throw new Error(
        `createZuno: failed to create default session: ${JSON.stringify(r.error)}`,
      );
    }
    defaultSessionId = r.value.id;
    return defaultSessionId;
  }

  function readableFromAsyncIterable<T>(iter: AsyncIterable<T>): ReadableStream<T> {
    const it = iter[Symbol.asyncIterator]();
    return new ReadableStream<T>({
      async pull(controller) {
        try {
          const result: IteratorResult<T> = await it.next();
          if (result.done === true) controller.close();
          else controller.enqueue(result.value);
        } catch (e) {
          controller.error(e);
        }
      },
      async cancel() {
        if (it.return !== undefined) await it.return();
      },
    });
  }

  return {
    async chat(prompt: string): Promise<string> {
      const sessionId = await getOrCreateDefaultSession();
      const appended = await storage.appendMessage({
        sessionId,
        role: 'user',
        parts: [{ type: 'text', text: prompt }],
      });
      if (!appended.isOk()) {
        throw new Error(`zuno.chat: appendMessage failed: ${JSON.stringify(appended.error)}`);
      }
      // Sessions transition to `completed` at the end of each runTurn; a
      // new user message reopens the session for the next turn. Mirrors
      // the api-gateway pattern (POST /agent/runs/:id/messages).
      await storage.updateSessionState(sessionId, { kind: 'running' });
      await storage.touchActivity(sessionId);
      const result = await agentLoop.runTurn({ sessionId });
      if (!result.isOk()) {
        throw new Error(`zuno.chat: runTurn failed: ${JSON.stringify(result.error)}`);
      }
      const msgs = await storage.getMessages(sessionId);
      if (!msgs.isOk()) {
        throw new Error(`zuno.chat: getMessages failed: ${JSON.stringify(msgs.error)}`);
      }
      // Walk from the end to find the most recent assistant message and
      // concatenate its text parts. Skips intermediate tool-call parts.
      for (let i = msgs.value.length - 1; i >= 0; i--) {
        const m = msgs.value[i];
        if (m === undefined || m.role !== 'assistant') continue;
        return m.parts
          .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
          .map((p) => p.text)
          .join('');
      }
      return '';
    },
    async stream(prompt: string): Promise<ReadableStream<UIMessageChunk>> {
      const sessionId = await getOrCreateDefaultSession();
      const appended = await storage.appendMessage({
        sessionId,
        role: 'user',
        parts: [{ type: 'text', text: prompt }],
      });
      if (!appended.isOk()) {
        throw new Error(`zuno.stream: appendMessage failed: ${JSON.stringify(appended.error)}`);
      }
      // Reopen the session — same pattern as `chat()`. See comment there.
      await storage.updateSessionState(sessionId, { kind: 'running' });
      await storage.touchActivity(sessionId);
      // Fire the run in the background; events flow through the stream.
      // Errors that escape runTurn surface as `turn.failed` events to the
      // consumer instead of being thrown out-of-band.
      agentLoop.runTurn({ sessionId }).catch(() => {});
      const iter = storage.subscribeEvents(sessionId);
      return readableFromAsyncIterable(eventsToChunks(iter));
    },
    reset(): void {
      defaultSessionId = null;
    },
    runTurn: (input) => agentLoop.runTurn(input),
    streamChatTurn: (input) => {
      const iter = storage.subscribeEvents(input.sessionId, input.after);
      return readableFromAsyncIterable(eventsToChunks(iter));
    },
    subscribeEvents: (sessionId, after) => storage.subscribeEvents(sessionId, after),
    createSession: (input) => storage.createSession(input),
    defaults,
    storage,
    agentLoop,
    shutdown: async () => {
      await storage.close();
    },
  };
}

function resolveSandbox(cfg: ZunoConfig['sandbox']): Sandbox {
  const resolved = cfg ?? { kind: 'direct-system' as const };
  switch (resolved.kind) {
    case 'direct-system': {
      const { kind: _kind, ...rest } = resolved;
      return createDirectSystemSandbox(rest);
    }
    case 'local-docker': {
      const { kind: _kind, ...rest } = resolved;
      return createDockerSandbox(rest);
    }
    case 'daytona': {
      const { kind: _kind, ...rest } = resolved;
      return createDaytonaSandbox(rest);
    }
  }
}

function resolveMemory(cfg: ZunoConfig['memory'], storage: Storage): MemoryProvider {
  if (cfg === undefined) return createBuiltinMemory(storage);
  if (cfg.kind === 'builtin') {
    const { kind: _kind, ...rest } = cfg;
    return createBuiltinMemory(storage, rest);
  }
  return cfg.provider;
}

function resolveSkills(cfg: ZunoConfig['skills']): SkillRepository {
  if (cfg === undefined || cfg.kind === 'noop') return createNoopSkillRepository();
  if (cfg.kind === 'filesystem') {
    const { kind: _kind, ...rest } = cfg;
    return createFsSkillRepository(rest);
  }
  return cfg.provider;
}

export type {
  AgentLoop,
  AgentLoopDeps,
  RunTurnInput,
  RunTurnOutput,
  TurnError,
} from '@zuno-ai/agent-loop';
export type { Storage, EventRow, Session } from '@zuno-ai/storage/interface';

// Tool authoring surface. Consumers should never have to reach into
// `@zuno-ai/shared` or install `neverthrow` to build a custom tool —
// everything they need lives on the SDK's main export.
export type {
  EventSequence,
  MemoryDraftId,
  MemoryEntryId,
  MessageId,
  OrgId,
  ScheduleId,
  ServiceAccountId,
  SessionId,
  TaskId,
  Tool,
  ToolContext,
  ToolError,
  UserId,
  WorkingCopyId,
  WorkspaceId,
} from '@zuno-ai/shared';
export {
  eventSequence,
  memoryDraftId,
  memoryEntryId,
  messageId,
  newId,
  orgId,
  scheduleId,
  serviceAccountId,
  sessionId,
  taskId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno-ai/shared';
export { ok, err, type Result } from 'neverthrow';
