import { Pool, type PoolClient } from 'pg';
import { err, ok, type Result } from 'neverthrow';
import {
  newId,
  sessionId as sessionIdBrand,
  type EventSequence,
  type MemoryDraftId,
  type MemoryEntryId,
  type MessageId,
  type OrgId,
  type SessionId,
  type TaskId,
  type UserId,
  type WorkingCopyId,
  type WorkspaceId,
} from '@zuno-ai/shared';
import type {
  AppendEventInput,
  AppendMemoryDraftInput,
  AppendMemoryInput,
  AppendMessageInput,
  CreateSessionInput,
  CreateTaskInput,
  CreateWorkingCopyInput,
  EventRow,
  ListOpts,
  MemoryDraft,
  MemoryEntry,
  Message,
  Session,
  SessionState,
  SetOrgSecretInput,
  Storage,
  StorageError,
  Task,
  TaskStatus,
  UIMessagePart,
  UpsertWorkspaceInput,
  Workspace,
  WorkingCopy,
  WorkspaceState,
} from '../interface/index.js';
import {
  actorToRow,
  parseAttachments,
  parseUIMessageParts,
  rowToMessage,
  rowToSession,
  rowToTask,
  sessionStateToJson,
} from './mappers.js';
import { rowToEvent, validateAgentEvent } from './event-mapper.js';
import {
  rowToMemoryDraft,
  rowToOrgMemoryEntry,
  rowToUserMemoryEntry,
  rowToWorkingCopy,
  rowToWorkspace,
} from './workspace-memory-mappers.js';
import {
  CryptoConfigError,
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
} from './secrets-crypto.js';

export interface PostgresStorageConfig {
  readonly connectionString: string;
  readonly poolSize?: number;
  /**
   * Postgres schema housing all Zuno tables. Defaults to `'zuno'`.
   * Multiple Zuno consumers can share one Postgres database by picking
   * different schema names (`'zuno'` and `'zuno_app2'`, say). Created
   * by `applyMigrations`; every connection acquired from the pool
   * routes bare-named SQL into this schema via the URL `options`
   * parameter (`-c search_path=…`), so all SQL in this module stays
   * bare-named.
   */
  readonly schema?: string;
  /**
   * 32-byte AES-256-GCM key as a hex string (64 chars). Required when
   * org_secrets methods are exercised; storage methods that touch encrypted
   * data return `unavailable` when no key is configured. See
   * `secrets-crypto.ts` for the wire format.
   */
  readonly secretEncryptionKey?: string;
}

const POSTGRES_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

export const DEFAULT_SCHEMA = 'zuno';

/**
 * Validate a Postgres identifier we splice into SQL. Permits the standard
 * unquoted-identifier shape (letter/underscore start, alnum + underscore
 * body, ≤63 chars). We splice rather than parameterize because Postgres
 * parameter placeholders aren't allowed in `SET search_path` /
 * `CREATE SCHEMA` positions.
 */
export function assertValidSchemaName(schema: string): void {
  if (!POSTGRES_IDENT_RE.test(schema)) {
    throw new Error(
      `invalid schema name "${schema}": must match ${String(POSTGRES_IDENT_RE)} (Postgres unquoted-identifier shape)`,
    );
  }
}

/**
 * Splice `search_path` into the connection string's `options` parameter
 * so every new connection from the pool resolves bare-named SQL into the
 * Zuno schema first, with `public` as the fallback (for Better Auth
 * tables or host-app tables that may live there). Setting it via the
 * connection URL is race-free: Postgres applies it before the first
 * query, unlike a `pool.on('connect')` listener which fires async.
 */
export function withSearchPath(connectionString: string, schema: string): string {
  assertValidSchemaName(schema);
  const url = new URL(connectionString);
  url.searchParams.set('options', `-c search_path="${schema}",public`);
  return url.toString();
}

export function createPostgresStorage(config: PostgresStorageConfig): Storage {
  const schema = config.schema ?? DEFAULT_SCHEMA;
  const pool = new Pool({
    connectionString: withSearchPath(config.connectionString, schema),
    max: config.poolSize ?? 10,
  });
  const encryptionKey =
    config.secretEncryptionKey !== undefined
      ? parseEncryptionKey(config.secretEncryptionKey)
      : null;
  return makeStorage({ kind: 'pool', pool }, encryptionKey);
}

type Executor = { kind: 'pool'; pool: Pool } | { kind: 'client'; client: PoolClient; pool: Pool };

interface SqlResult<R> {
  readonly rows: readonly R[];
}

async function exec(executor: Executor, text: string, params: readonly unknown[]): Promise<SqlResult<unknown>> {
  const mutableParams = [...params];
  if (executor.kind === 'client') {
    const out = await executor.client.query(text, mutableParams);
    return { rows: out.rows };
  }
  const out = await executor.pool.query(text, mutableParams);
  return { rows: out.rows };
}

function unavailable(reason: unknown): { kind: 'unavailable'; reason: string } {
  return { kind: 'unavailable', reason: reason instanceof Error ? reason.message : String(reason) };
}

function notImplemented(method: string): never {
  throw new Error(`Storage.${method}: not yet implemented (out of M1 ticket #01 scope)`);
}

function isPgUniqueViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null || !('code' in e)) return false;
  return e.code === '23505';
}

const SECRET_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function validateSecretName(
  name: string,
): { kind: 'invariant_violation'; reason: string } | null {
  if (!SECRET_NAME_RE.test(name)) {
    return {
      kind: 'invariant_violation',
      reason: `secret name "${name}" must match ${String(SECRET_NAME_RE)} (POSIX env-var-shaped: uppercase, leading letter, ≤64 chars)`,
    };
  }
  return null;
}

function makeStorage(executor: Executor, encryptionKey: Buffer | null): Storage {
  return {
    async createSession(input: CreateSessionInput): Promise<Result<Session, StorageError>> {
      const id = newId();
      const { actor_kind, actor_id } = actorToRow(
        input.actor.kind === 'user'
          ? { kind: 'user', userId: input.actor.userId }
          : { kind: 'service_account', serviceAccountId: input.actor.serviceAccountId },
      );
      const stateJson = sessionStateToJson({ kind: 'pending' });
      try {
        const result = await exec(
          executor,
          `INSERT INTO agent_sessions
             (id, org_id, actor_kind, actor_id, parent_session_id, workspace_id, working_copy_id,
              state, iteration_budget, iterations_used, token_budget_usd)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 0, $10)
           RETURNING *`,
          [
            id,
            input.orgId,
            actor_kind,
            actor_id,
            input.parentSessionId ?? null,
            input.workspaceId ?? null,
            null,
            stateJson,
            input.iterationBudget ?? 1000,
            input.tokenBudgetUsd ?? null,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'invariant_violation', reason: 'INSERT returned no row' });
        return ok(rowToSession(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async getSession(id: SessionId): Promise<Result<Session, StorageError>> {
      try {
        const result = await exec(executor, `SELECT * FROM agent_sessions WHERE id = $1`, [id]);
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'not_found', resource: 'agent_session', id });
        return ok(rowToSession(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listSessionsForUser(
      userIdValue: UserId,
      opts: ListOpts,
    ): Promise<Result<readonly Session[], StorageError>> {
      try {
        const limit = opts.limit ?? 50;
        const result = await exec(
          executor,
          `SELECT * FROM agent_sessions
           WHERE actor_kind = 'user' AND actor_id = $1
           ORDER BY started_at DESC
           LIMIT $2`,
          [userIdValue, limit],
        );
        return ok(result.rows.map(rowToSession));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async updateSessionState(id: SessionId, state: SessionState): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions
             SET state = $1::jsonb,
                 ended_at = CASE WHEN $2::boolean THEN now() ELSE ended_at END,
                 end_reason = CASE WHEN $2::boolean THEN $3::text ELSE end_reason END
           WHERE id = $4`,
          [
            sessionStateToJson(state),
            state.kind === 'completed' || state.kind === 'failed',
            state.kind === 'failed' ? state.reason : null,
            id,
          ],
        );
        // UPDATE without RETURNING gives no rows; verify the row exists if we got nothing back.
        if (result.rows.length === 0) {
          const existing = await exec(executor, `SELECT id FROM agent_sessions WHERE id = $1`, [id]);
          if (existing.rows.length === 0) return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async setHeartbeat(id: SessionId, at: Date): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions SET heartbeat_at = $1 WHERE id = $2 RETURNING id`,
          [at, id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async setSessionWorkspace(
      id: SessionId,
      workspaceIdValue: WorkspaceId,
      workingCopyIdValue: WorkingCopyId,
    ): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions SET workspace_id = $1, working_copy_id = $2 WHERE id = $3 RETURNING id`,
          [workspaceIdValue, workingCopyIdValue, id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async setWorkspaceState(
      id: SessionId,
      state: WorkspaceState,
      archiveRef?: string | null,
      workingCopyIdValue?: WorkingCopyId | null,
    ): Promise<Result<void, StorageError>> {
      // Composite UPDATE: writes workspace_state always; archive_ref +
      // working_copy_id only when the caller passed an explicit value
      // (undefined === leave alone, null === clear).
      const sets: string[] = ['workspace_state = $1'];
      const params: unknown[] = [state];
      if (archiveRef !== undefined) {
        params.push(archiveRef);
        sets.push(`archive_ref = $${String(params.length)}`);
      }
      if (workingCopyIdValue !== undefined) {
        params.push(workingCopyIdValue);
        sets.push(`working_copy_id = $${String(params.length)}`);
      }
      params.push(id);
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions SET ${sets.join(', ')} WHERE id = $${String(params.length)} RETURNING id`,
          params,
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async touchActivity(id: SessionId): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions SET last_activity_at = now() WHERE id = $1 RETURNING id`,
          [id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listSessionsByWorkspaceState(
      state: WorkspaceState,
      olderThan?: Date,
    ): Promise<Result<readonly Session[], StorageError>> {
      try {
        const result =
          olderThan === undefined
            ? await exec(
                executor,
                `SELECT * FROM agent_sessions WHERE workspace_state = $1 ORDER BY last_activity_at ASC`,
                [state],
              )
            : await exec(
                executor,
                `SELECT * FROM agent_sessions
                   WHERE workspace_state = $1 AND last_activity_at < $2
                   ORDER BY last_activity_at ASC`,
                [state, olderThan],
              );
        return ok(result.rows.map(rowToSession));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async setSessionIterations(id: SessionId, used: number): Promise<Result<void, StorageError>> {
      if (!Number.isInteger(used) || used < 0) {
        return err({
          kind: 'invariant_violation',
          reason: `iterationsUsed must be a non-negative integer, got ${String(used)}`,
        });
      }
      try {
        const result = await exec(
          executor,
          `UPDATE agent_sessions SET iterations_used = $1 WHERE id = $2 RETURNING id`,
          [used, id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'agent_session', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async reapStaleSessions(thresholdMs: number): Promise<Result<readonly SessionId[], StorageError>> {
      try {
        // Find running sessions that need claiming: either NULL heartbeat
        // (fresh session, never picked up) OR heartbeat older than threshold
        // (worker died mid-run). Both transition to worker_lost atomically;
        // the worker's tick loop runTurn()s them, which flips state back to
        // running with a fresh heartbeat.
        const result = await exec(
          executor,
          `UPDATE agent_sessions
             SET state = jsonb_build_object(
                   'kind', 'worker_lost',
                   'lastHeartbeatAt',
                     CASE WHEN heartbeat_at IS NULL THEN NULL
                          ELSE to_char(heartbeat_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                     END
                 )
           WHERE (state->>'kind') = 'running'
             AND (heartbeat_at IS NULL
                  OR heartbeat_at < (now() - ($1 || ' milliseconds')::interval))
           RETURNING id`,
          [String(thresholdMs)],
        );
        const ids: SessionId[] = [];
        for (const row of result.rows) {
          if (typeof row !== 'object' || row === null || !('id' in row)) continue;
          const id = row.id;
          if (typeof id !== 'string') continue;
          ids.push(sessionIdBrand(id));
        }
        return ok(ids);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async appendMessage(input: AppendMessageInput): Promise<Result<Message, StorageError>> {
      const id = newId();
      // Boundary validation: bad parts must not reach the DB.
      try {
        parseUIMessageParts(input.parts);
        if (input.attachments !== undefined) parseAttachments(input.attachments);
      } catch (e) {
        return err({ kind: 'invariant_violation', reason: e instanceof Error ? e.message : String(e) });
      }
      try {
        const result = await exec(
          executor,
          `INSERT INTO messages (id, session_id, role, parts, attachments, token_count_in, token_count_out)
           VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)
           RETURNING *`,
          [
            id,
            input.sessionId,
            input.role,
            JSON.stringify(input.parts),
            input.attachments !== undefined ? JSON.stringify(input.attachments) : null,
            input.tokenCountIn ?? null,
            input.tokenCountOut ?? null,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'invariant_violation', reason: 'INSERT returned no row' });
        return ok(rowToMessage(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async updateMessageParts(
      id: MessageId,
      parts: readonly UIMessagePart[],
    ): Promise<Result<void, StorageError>> {
      try {
        parseUIMessageParts(parts);
      } catch (e) {
        return err({ kind: 'invariant_violation', reason: e instanceof Error ? e.message : String(e) });
      }
      try {
        const result = await exec(
          executor,
          `UPDATE messages
             SET parts = $1::jsonb,
                 updated_at = now()
           WHERE id = $2
           RETURNING id`,
          [JSON.stringify(parts), id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'message', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async getMessages(
      sessionIdValue: SessionId,
      opts?: ListOpts,
    ): Promise<Result<readonly Message[], StorageError>> {
      try {
        const limit = opts?.limit ?? 1000;
        const result = await exec(
          executor,
          `SELECT * FROM messages
           WHERE session_id = $1
           ORDER BY created_at ASC, id ASC
           LIMIT $2`,
          [sessionIdValue, limit],
        );
        return ok(result.rows.map(rowToMessage));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async createTask(input: CreateTaskInput): Promise<Result<Task, StorageError>> {
      const id = newId();
      try {
        const result = await exec(
          executor,
          `INSERT INTO tasks (id, parent_session_id, brief, status, child_session_id)
           VALUES ($1, $2, $3::jsonb, 'pending', $4)
           RETURNING *`,
          [id, input.parentSessionId, JSON.stringify(input.brief), input.childSessionId ?? null],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'invariant_violation', reason: 'INSERT returned no row' });
        return ok(rowToTask(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async getTask(id: TaskId): Promise<Result<Task, StorageError>> {
      try {
        const result = await exec(executor, `SELECT * FROM tasks WHERE id = $1`, [id]);
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'not_found', resource: 'task', id });
        return ok(rowToTask(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listChildTasks(parentSessionIdValue: SessionId): Promise<Result<readonly Task[], StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM tasks WHERE parent_session_id = $1 ORDER BY created_at ASC, id ASC`,
          [parentSessionIdValue],
        );
        return ok(result.rows.map(rowToTask));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async updateTaskStatus(id: TaskId, status: TaskStatus): Promise<Result<void, StorageError>> {
      try {
        const isTerminal = status === 'completed' || status === 'failed' || status === 'cancelled';
        const result = await exec(
          executor,
          `UPDATE tasks
             SET status = $1,
                 ended_at = CASE WHEN $2::boolean THEN now() ELSE ended_at END
           WHERE id = $3
           RETURNING id`,
          [status, isTerminal, id],
        );
        if (result.rows.length === 0) return err({ kind: 'not_found', resource: 'task', id });
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async findTaskByChildSession(
      childSessionIdValue: SessionId,
    ): Promise<Result<Task | null, StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM tasks WHERE child_session_id = $1 LIMIT 1`,
          [childSessionIdValue],
        );
        const row = result.rows[0];
        if (row === undefined) return ok(null);
        return ok(rowToTask(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async completeTask(
      id: TaskId,
      outcome: {
        readonly status: 'completed' | 'failed' | 'cancelled';
        readonly artifactPath: string | null;
        readonly oneLineNote: string | null;
      },
    ): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE tasks
             SET status = $1,
                 artifact_path = $2,
                 one_line_note = $3,
                 ended_at = now()
           WHERE id = $4
           RETURNING id`,
          [outcome.status, outcome.artifactPath, outcome.oneLineNote, id],
        );
        if (result.rows.length === 0) return err({ kind: 'not_found', resource: 'task', id });
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async appendEvent(input: AppendEventInput): Promise<Result<EventRow, StorageError>> {
      try {
        validateAgentEvent(input.event);
      } catch (e) {
        return err({ kind: 'invariant_violation', reason: e instanceof Error ? e.message : String(e) });
      }
      const id = newId();
      const eventKind = input.event.kind;
      const payloadJson = JSON.stringify(input.event.payload);
      // Concurrent appends to the same session may compute the same MAX+1.
      // Postgres rejects the duplicate via the (session_id, sequence) unique
      // index; we retry, recomputing MAX. For 50 concurrent appends this
      // converges within ~50 attempts.
      for (let attempt = 0; attempt < 100; attempt++) {
        try {
          const result = await exec(
            executor,
            `WITH next_seq AS (
               SELECT COALESCE((SELECT MAX(sequence) FROM events WHERE session_id = $2), 0) + 1 AS seq
             )
             INSERT INTO events (id, session_id, sequence, kind, payload)
             SELECT $1, $2, next_seq.seq, $3, $4::jsonb
             FROM next_seq
             RETURNING *`,
            [id, input.sessionId, eventKind, payloadJson],
          );
          const row = result.rows[0];
          if (row === undefined) {
            return err({ kind: 'invariant_violation', reason: 'INSERT returned no row' });
          }
          return ok(rowToEvent(row));
        } catch (e) {
          // pg unique_violation = 23505
          if (isPgUniqueViolation(e)) {
            // brief jittered backoff to spread retries
            await new Promise<void>((resolve) => setTimeout(resolve, Math.random() * 5));
            continue;
          }
          return err(unavailable(e));
        }
      }
      return err({ kind: 'conflict', reason: 'appendEvent retry budget exhausted' });
    },

    async getEvents(
      sessionIdValue: SessionId,
      after?: EventSequence,
    ): Promise<Result<readonly EventRow[], StorageError>> {
      try {
        const afterSeq = after !== undefined ? Number(after) : 0;
        const result = await exec(
          executor,
          `SELECT * FROM events
           WHERE session_id = $1 AND sequence > $2
           ORDER BY sequence ASC`,
          [sessionIdValue, afterSeq],
        );
        return ok(result.rows.map(rowToEvent));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    subscribeEvents(sessionIdValue: SessionId, after?: EventSequence): AsyncIterable<EventRow> {
      if (executor.kind !== 'pool') {
        return {
          [Symbol.asyncIterator]() {
            return {
              next: () => Promise.resolve({ value: undefined, done: true as const }),
            };
          },
        };
      }
      const pool = executor.pool;
      let lastSeq = after !== undefined ? Number(after) : 0;
      // Polling-only for M1. LISTEN/NOTIFY tracked in FOLLOW_UPS.md as a perf
      // upgrade. Wrapped iterator + AbortController so the consumer's `break`
      // (which calls iterator.return()) aborts the polling sleep promptly
      // rather than waiting up to 200ms — and so a stranded iterator can't
      // poll a closed pool.
      const ac = new AbortController();
      // Wrap aborted access in a function call so TS doesn't narrow the
      // boolean to a constant after the while-condition check.
      const isAborted = (): boolean => ac.signal.aborted;

      async function* iterate(): AsyncIterable<EventRow> {
        while (!isAborted()) {
          const next = await pool.query(
            `SELECT * FROM events WHERE session_id = $1 AND sequence > $2 ORDER BY sequence ASC`,
            [sessionIdValue, lastSeq],
          );
          if (isAborted()) return;
          for (const row of next.rows) {
            if (isAborted()) return;
            const ev = rowToEvent(row);
            lastSeq = Number(ev.sequence);
            yield ev;
          }
          if (isAborted()) return;
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 200);
            ac.signal.addEventListener(
              'abort',
              () => {
                clearTimeout(t);
                resolve();
              },
              { once: true },
            );
          });
        }
      }

      const innerIter = iterate()[Symbol.asyncIterator]();
      return {
        [Symbol.asyncIterator]() {
          return {
            async next() {
              return innerIter.next();
            },
            async return(value?: unknown) {
              ac.abort();
              if (innerIter.return !== undefined) {
                await innerIter.return(value);
              }
              return { value: undefined, done: true as const };
            },
          };
        },
      };
    },

    createSchedule(_input) {
      return notImplemented('createSchedule');
    },
    getSchedule(_id) {
      return notImplemented('getSchedule');
    },
    listDueSchedules(_at) {
      return notImplemented('listDueSchedules');
    },
    markScheduleFired(_id, _nextRunAt) {
      return notImplemented('markScheduleFired');
    },
    pauseSchedule(_id, _reason) {
      return notImplemented('pauseSchedule');
    },

    async upsertWorkspace(input: UpsertWorkspaceInput): Promise<Result<Workspace, StorageError>> {
      // Workspaces are keyed on (org_id, sandbox_kind) since the M2 walk-back.
      try {
        const result = await exec(
          executor,
          `INSERT INTO workspaces (id, org_id, sandbox_kind, sandbox_ref, base_snapshot, status)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (org_id, sandbox_kind) WHERE deleted_at IS NULL
           DO UPDATE SET sandbox_ref = EXCLUDED.sandbox_ref,
                         base_snapshot = EXCLUDED.base_snapshot,
                         status = EXCLUDED.status,
                         last_used_at = now()
           RETURNING *`,
          [
            newId(),
            input.orgId,
            input.sandboxKind,
            input.sandboxRef,
            input.baseSnapshot ?? null,
            input.status,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'unavailable', reason: 'upsert returned no row' });
        return ok(rowToWorkspace(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async getWorkspace(
      orgIdValue: OrgId,
      sandboxKind: string,
    ): Promise<Result<Workspace | null, StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM workspaces WHERE org_id = $1 AND sandbox_kind = $2 AND deleted_at IS NULL`,
          [orgIdValue, sandboxKind],
        );
        const row = result.rows[0];
        if (row === undefined) return ok(null);
        return ok(rowToWorkspace(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async createWorkingCopy(
      input: CreateWorkingCopyInput,
    ): Promise<Result<WorkingCopy, StorageError>> {
      try {
        const result = await exec(
          executor,
          `INSERT INTO working_copies (id, workspace_id, session_id, sandbox_ref, branch_name, status)
           VALUES ($1, $2, $3, $4, $5, 'active')
           RETURNING *`,
          [newId(), input.workspaceId, input.sessionId, input.sandboxRef, input.branchName],
        );
        const row = result.rows[0];
        if (row === undefined) {
          return err({ kind: 'unavailable', reason: 'insert returned no row' });
        }
        return ok(rowToWorkingCopy(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async destroyWorkingCopy(id: WorkingCopyId): Promise<Result<void, StorageError>> {
      try {
        const result = await exec(
          executor,
          `UPDATE working_copies SET status = 'destroyed', destroyed_at = now()
           WHERE id = $1 RETURNING id`,
          [id],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'working_copy', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listOrgMemory(
      orgIdValue: OrgId,
    ): Promise<Result<readonly MemoryEntry[], StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM org_memory_entries WHERE org_id = $1 ORDER BY created_at`,
          [orgIdValue],
        );
        return ok(result.rows.map(rowToOrgMemoryEntry));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listUserMemory(
      orgIdValue: OrgId,
      userIdValue: UserId,
    ): Promise<Result<readonly MemoryEntry[], StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM user_memory_entries WHERE org_id = $1 AND user_id = $2 ORDER BY created_at`,
          [orgIdValue, userIdValue],
        );
        return ok(result.rows.map(rowToUserMemoryEntry));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async appendMemory(
      input: AppendMemoryInput,
    ): Promise<Result<MemoryEntry, StorageError>> {
      const charCount = input.content.length;
      if (input.userId === null) {
        if (input.source !== 'admin' && input.source !== 'promoted_draft') {
          return err({
            kind: 'invariant_violation',
            reason: `org-memory entries require source 'admin' | 'promoted_draft', got '${input.source}'`,
          });
        }
        try {
          const result = await exec(
            executor,
            `INSERT INTO org_memory_entries (id, org_id, content, char_count, source, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [
              newId(),
              input.orgId,
              input.content,
              charCount,
              input.source,
              input.createdBy ?? null,
            ],
          );
          const row = result.rows[0];
          if (row === undefined) return err({ kind: 'unavailable', reason: 'insert returned no row' });
          return ok(rowToOrgMemoryEntry(row));
        } catch (e) {
          return err(unavailable(e));
        }
      }
      if (input.source !== 'user') {
        return err({
          kind: 'invariant_violation',
          reason: `user-memory entries require source 'user', got '${input.source}'`,
        });
      }
      try {
        const result = await exec(
          executor,
          `INSERT INTO user_memory_entries (id, org_id, user_id, content, char_count)
           VALUES ($1, $2, $3, $4, $5) RETURNING *`,
          [newId(), input.orgId, input.userId, input.content, charCount],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'unavailable', reason: 'insert returned no row' });
        return ok(rowToUserMemoryEntry(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async removeMemory(id: MemoryEntryId): Promise<Result<void, StorageError>> {
      try {
        // The interface uses one MemoryEntryId; the underlying tables are
        // separate. Try user first, then org. A row exists in exactly one
        // (the brand helper carries no discriminator).
        const userResult = await exec(
          executor,
          `DELETE FROM user_memory_entries WHERE id = $1 RETURNING id`,
          [id],
        );
        if (userResult.rows.length > 0) return ok(undefined);
        const orgResult = await exec(
          executor,
          `DELETE FROM org_memory_entries WHERE id = $1 RETURNING id`,
          [id],
        );
        if (orgResult.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'memory_entry', id });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async incrementMemoryHits(
      ids: readonly MemoryEntryId[],
    ): Promise<Result<void, StorageError>> {
      if (ids.length === 0) return ok(undefined);
      // Branded ids are strings at runtime; pg's array binding takes plain
      // strings. Materialize via String() to widen without a cast.
      const idStrings: string[] = ids.map((i) => String(i));
      try {
        // Fan out across both tables — ids are unique across user_memory and
        // org_memory, so each id matches at most one row in one table; we
        // rely on the database to silently no-op the misses.
        await exec(
          executor,
          `UPDATE user_memory_entries SET hit_count = hit_count + 1 WHERE id = ANY($1::uuid[])`,
          [idStrings],
        );
        await exec(
          executor,
          `UPDATE org_memory_entries SET hit_count = hit_count + 1 WHERE id = ANY($1::uuid[])`,
          [idStrings],
        );
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async mapThread(input): Promise<Result<void, StorageError>> {
      try {
        await exec(
          executor,
          `INSERT INTO chat_thread_session_map (platform, thread_id, session_id)
           VALUES ($1, $2, $3)
           ON CONFLICT (platform, thread_id)
           DO UPDATE SET session_id = EXCLUDED.session_id, created_at = now()`,
          [input.platform, input.threadId, input.sessionId],
        );
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async getSessionForThread(platform, threadId): Promise<Result<SessionId, StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT session_id FROM chat_thread_session_map WHERE platform = $1 AND thread_id = $2`,
          [platform, threadId],
        );
        const row = result.rows[0];
        if (row === undefined || typeof row !== 'object' || row === null) {
          return err({ kind: 'not_found', resource: 'chat_thread_session_map', id: `${platform}:${threadId}` });
        }
        if (!('session_id' in row)) {
          return err({ kind: 'unavailable', reason: 'session_id missing from row' });
        }
        const value = row.session_id;
        if (typeof value !== 'string') {
          return err({ kind: 'unavailable', reason: 'session_id is not a string' });
        }
        return ok(sessionIdBrand(value));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async appendMemoryDraft(
      input: AppendMemoryDraftInput,
    ): Promise<Result<MemoryDraft, StorageError>> {
      try {
        const result = await exec(
          executor,
          `INSERT INTO org_memory_drafts (id, org_id, draft_kind, proposed_content, source_session_id, status)
           VALUES ($1, $2, $3, $4, $5, 'pending') RETURNING *`,
          [
            newId(),
            input.orgId,
            input.draftKind,
            input.proposedContent,
            input.sourceSessionId,
          ],
        );
        const row = result.rows[0];
        if (row === undefined) return err({ kind: 'unavailable', reason: 'insert returned no row' });
        return ok(rowToMemoryDraft(row));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async listMemoryDrafts(
      orgIdValue: OrgId,
    ): Promise<Result<readonly MemoryDraft[], StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT * FROM org_memory_drafts WHERE org_id = $1 ORDER BY created_at`,
          [orgIdValue],
        );
        return ok(result.rows.map(rowToMemoryDraft));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async promoteMemoryDraft(
      id: MemoryDraftId,
    ): Promise<Result<MemoryEntry, StorageError>> {
      // Promote within a transaction so the draft flip + the entry insert are
      // atomic. Caller can be either pool-level or already-in-tx; we use the
      // existing executor.
      try {
        const draftRow = await exec(
          executor,
          `SELECT * FROM org_memory_drafts WHERE id = $1 AND status = 'pending' FOR UPDATE`,
          [id],
        );
        const draft = draftRow.rows[0];
        if (draft === undefined) {
          return err({ kind: 'not_found', resource: 'memory_draft', id });
        }
        const parsed = rowToMemoryDraft(draft);
        if (parsed.draftKind !== 'memory') {
          return err({
            kind: 'invariant_violation',
            reason: `promoteMemoryDraft only supports draftKind='memory', got '${parsed.draftKind}'`,
          });
        }
        const newEntryId = newId();
        const insert = await exec(
          executor,
          `INSERT INTO org_memory_entries (id, org_id, content, char_count, source)
           VALUES ($1, $2, $3, $4, 'promoted_draft') RETURNING *`,
          [newEntryId, parsed.orgId, parsed.proposedContent, parsed.proposedContent.length],
        );
        const insertedRow = insert.rows[0];
        if (insertedRow === undefined) {
          return err({ kind: 'unavailable', reason: 'promote insert returned no row' });
        }
        await exec(
          executor,
          `UPDATE org_memory_drafts SET status = 'approved', promoted_to_id = $1, reviewed_at = now() WHERE id = $2`,
          [newEntryId, id],
        );
        return ok(rowToOrgMemoryEntry(insertedRow));
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async setOrgSecret(input: SetOrgSecretInput): Promise<Result<void, StorageError>> {
      if (encryptionKey === null) {
        return err({
          kind: 'unavailable',
          reason: 'ZUNO_SECRET_ENCRYPTION_KEY not configured; secrets disabled',
        });
      }
      const nameValidation = validateSecretName(input.name);
      if (nameValidation !== null) return err(nameValidation);
      try {
        const blob = encryptSecret(input.value, encryptionKey);
        // PRIMARY KEY (org_id, name) — upsert with un-soft-delete on conflict.
        const result = await exec(
          executor,
          `INSERT INTO org_secrets (org_id, name, value_encrypted, created_by)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (org_id, name)
           DO UPDATE SET value_encrypted = EXCLUDED.value_encrypted,
                         updated_at = now(),
                         deleted_at = NULL
           RETURNING org_id`,
          [input.orgId, input.name, blob, input.createdBy],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'unavailable', reason: 'upsert returned no row' });
        }
        return ok(undefined);
      } catch (e) {
        if (e instanceof CryptoConfigError) {
          return err({ kind: 'unavailable', reason: e.message });
        }
        return err(unavailable(e));
      }
    },

    async getOrgSecrets(
      orgIdValue: OrgId,
    ): Promise<Result<Readonly<Record<string, string>>, StorageError>> {
      if (encryptionKey === null) {
        return err({
          kind: 'unavailable',
          reason: 'ZUNO_SECRET_ENCRYPTION_KEY not configured; secrets disabled',
        });
      }
      try {
        const result = await exec(
          executor,
          `SELECT name, value_encrypted FROM org_secrets
           WHERE org_id = $1 AND deleted_at IS NULL`,
          [orgIdValue],
        );
        const out: Record<string, string> = {};
        for (const row of result.rows) {
          if (
            typeof row !== 'object' ||
            row === null ||
            !('name' in row) ||
            !('value_encrypted' in row)
          ) {
            continue;
          }
          const { name, value_encrypted } = row;
          if (typeof name !== 'string' || !Buffer.isBuffer(value_encrypted)) continue;
          out[name] = decryptSecret(value_encrypted, encryptionKey);
        }
        return ok(out);
      } catch (e) {
        if (e instanceof CryptoConfigError) {
          return err({ kind: 'unavailable', reason: e.message });
        }
        return err(unavailable(e));
      }
    },

    async listOrgSecretNames(
      orgIdValue: OrgId,
    ): Promise<Result<readonly string[], StorageError>> {
      try {
        const result = await exec(
          executor,
          `SELECT name FROM org_secrets
           WHERE org_id = $1 AND deleted_at IS NULL
           ORDER BY name`,
          [orgIdValue],
        );
        const out: string[] = [];
        for (const row of result.rows) {
          if (typeof row !== 'object' || row === null || !('name' in row)) continue;
          const { name } = row;
          if (typeof name === 'string') out.push(name);
        }
        return ok(out);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async removeOrgSecret(
      orgIdValue: OrgId,
      name: string,
    ): Promise<Result<void, StorageError>> {
      const nameValidation = validateSecretName(name);
      if (nameValidation !== null) return err(nameValidation);
      try {
        const result = await exec(
          executor,
          `UPDATE org_secrets SET deleted_at = now()
           WHERE org_id = $1 AND name = $2 AND deleted_at IS NULL
           RETURNING org_id`,
          [orgIdValue, name],
        );
        if (result.rows.length === 0) {
          return err({ kind: 'not_found', resource: 'org_secret', id: name });
        }
        return ok(undefined);
      } catch (e) {
        return err(unavailable(e));
      }
    },

    async close(): Promise<void> {
      if (executor.kind === 'pool') {
        await executor.pool.end();
      }
      // when called on a transactional executor, it's a no-op — the outer
      // (pool-owning) handle is responsible for the lifecycle.
    },

    async transaction<T>(
      fn: (tx: Storage) => Promise<Result<T, StorageError>>,
    ): Promise<Result<T, StorageError>> {
      if (executor.kind === 'client') {
        return fn(makeStorage(executor, encryptionKey));
      }
      const client = await executor.pool.connect();
      try {
        await client.query('BEGIN');
        const txStorage = makeStorage({ kind: 'client', client, pool: executor.pool }, encryptionKey);
        const result = await fn(txStorage);
        if (result.isOk()) {
          await client.query('COMMIT');
        } else {
          await client.query('ROLLBACK');
        }
        return result;
      } catch (e) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore — connection probably already errored
        }
        return err(unavailable(e));
      } finally {
        client.release();
      }
    },
  };
}
