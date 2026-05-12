/**
 * `@zuno/sdk` — embed Zuno in a Node app.
 *
 * The high-level `createZuno(config)` factory wires the underlying
 * packages (`@zuno/agent-loop`, `@zuno/storage`, `@zuno/sandbox-*`,
 * `@zuno/memory`, `@zuno/skills`, `@zuno/ai-sdk-stream`) into a single
 * `ZunoClient` with a small, stable surface. Power users should drop
 * down to the sub-path exports (`@zuno/sdk/agent-loop`,
 * `@zuno/sdk/storage`, …) when they need finer-grained control.
 *
 * See `packages/sdk/README.md` for a worked quick-start.
 */

import type { LanguageModel, UIMessageChunk } from 'ai';
import {
  createAgentLoop,
  type AgentLoop,
  type AgentLoopDeps,
  type RunTurnInput,
  type RunTurnOutput,
  type TurnError,
} from '@zuno/agent-loop';
import { eventsToChunks } from '@zuno/ai-sdk-stream';
import { createBuiltinMemory, type BuiltinMemoryConfig } from '@zuno/memory';
import type { MemoryProvider } from '@zuno/memory/interface';
import type { Sandbox } from '@zuno/sandbox/interface';
import { createDaytonaSandbox, type DaytonaSandboxConfig } from '@zuno/sandbox-daytona';
import {
  createDirectSystemSandbox,
  type DirectSystemSandboxConfig,
} from '@zuno/sandbox-direct-system';
import {
  createDockerSandbox,
  type DockerSandboxConfig,
} from '@zuno/sandbox-local-docker';
import {
  createFsSkillRepository,
  createNoopSkillRepository,
  type FsSkillRepositoryConfig,
} from '@zuno/skills';
import type { SkillRepository } from '@zuno/skills/interface';
import {
  applyMigrations,
  createPostgresStorage,
  type PostgresStorageConfig,
} from '@zuno/storage';
import type { EventRow, Session, Storage, StorageError } from '@zuno/storage/interface';
import type { EventSequence, SessionId, Tool } from '@zuno/shared';
import type { Result } from 'neverthrow';

export interface ZunoConfig {
  /**
   * Postgres connection. The SDK will run migrations on first startup
   * if `runMigrations` is `true` (default `false`); otherwise the host
   * is responsible for calling `applyMigrations` separately.
   */
  readonly database: Pick<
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
   * use (per-package peer-deps story, §5 of issue #55).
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
   * provider (§memory layer 1+2 of TECH_SPEC); `'custom'` accepts a
   * pre-built provider. Defaults to `'builtin'`.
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
   * Run one agent turn synchronously. Returns when the model finishes
   * (text + any tool calls dispatched, persisted to storage).
   */
  runTurn(input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>>;
  /**
   * Open a v6 UIMessage stream over a session's event log. The returned
   * `ReadableStream<UIMessageChunk>` can be piped straight into v6
   * consumers (`useChat`, `readUIMessageStream`, AI Elements). Closes
   * after the run reaches a terminal state.
   */
  streamChatTurn(input: StreamChatTurnInput): ReadableStream<UIMessageChunk>;
  /**
   * Subscribe to the typed `AgentEvent` log for a session. Use this for
   * in-process observability / overlay layers; for browser consumption
   * use `streamChatTurn` (which translates to v6 chunks).
   */
  subscribeEvents(sessionId: SessionId, after?: EventSequence): AsyncIterable<EventRow>;
  /** Direct passthrough to `Storage.createSession`. */
  createSession(input: Parameters<Storage['createSession']>[0]): Promise<Result<Session, StorageError>>;
  /** Underlying storage instance — escape hatch for callers that need it. */
  readonly storage: Storage;
  /** Underlying agent loop — escape hatch for callers that need it. */
  readonly agentLoop: AgentLoop;
  /** Tear down pools and any sandbox-side connections. Idempotent. */
  shutdown(): Promise<void>;
}

export async function createZuno(config: ZunoConfig): Promise<ZunoClient> {
  const storage = createPostgresStorage({
    connectionString: config.database.connectionString,
    ...(config.database.schema !== undefined ? { schema: config.database.schema } : {}),
    ...(config.database.poolSize !== undefined ? { poolSize: config.database.poolSize } : {}),
    ...(config.database.secretEncryptionKey !== undefined
      ? { secretEncryptionKey: config.database.secretEncryptionKey }
      : {}),
  });

  if (config.database.runMigrations === true) {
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

  return {
    runTurn: (input) => agentLoop.runTurn(input),
    streamChatTurn: (input) => {
      const iter = storage.subscribeEvents(input.sessionId, input.after);
      return readableFromAsyncIterable(eventsToChunks(iter));
    },
    subscribeEvents: (sessionId, after) => storage.subscribeEvents(sessionId, after),
    createSession: (input) => storage.createSession(input),
    storage,
    agentLoop,
    shutdown: async () => {
      await storage.close();
    },
  };
}

function resolveSandbox(cfg: ZunoConfig['sandbox']): Sandbox {
  if (cfg === undefined || cfg.kind === 'direct-system') {
    const { kind: _kind, ...rest } = cfg ?? { kind: 'direct-system' as const };
    return createDirectSystemSandbox(rest);
  }
  if (cfg.kind === 'local-docker') {
    const { kind: _kind, ...rest } = cfg;
    return createDockerSandbox(rest);
  }
  if (cfg.kind === 'daytona') {
    const { kind: _kind, ...rest } = cfg;
    return createDaytonaSandbox(rest);
  }
  // Exhaustive check for the discriminated union.
  const _exhaustive: never = cfg;
  throw new Error(`unknown sandbox kind: ${JSON.stringify(_exhaustive)}`);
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

/**
 * Adapter from an `AsyncIterable<T>` to a Web `ReadableStream<T>`. Used
 * by `streamChatTurn` so consumers get a v6-friendly stream they can
 * pipe through `readUIMessageStream` or convert to a Response body.
 * Cancelling the reader propagates back via `iterator.return()`.
 */
function readableFromAsyncIterable<T>(iter: AsyncIterable<T>): ReadableStream<T> {
  const it = iter[Symbol.asyncIterator]();
  return new ReadableStream<T>({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      if (it.return !== undefined) await it.return();
    },
  });
}

export type {
  AgentLoop,
  AgentLoopDeps,
  RunTurnInput,
  RunTurnOutput,
  TurnError,
} from '@zuno/agent-loop';
export type { Storage, EventRow, Session } from '@zuno/storage/interface';
export type { SessionId, EventSequence } from '@zuno/shared';
