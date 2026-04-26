import { Pool, type PoolClient } from 'pg';
import { err, ok, type Result } from 'neverthrow';
import {
  newId,
  sessionId as sessionIdBrand,
  type EventSequence,
  type MessageId,
  type SessionId,
  type TaskId,
  type UserId,
} from '@zuno/shared';
import type {
  AppendEventInput,
  AppendMessageInput,
  CreateSessionInput,
  CreateTaskInput,
  EventRow,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  Task,
  TaskStatus,
  UIMessagePart,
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

export interface PostgresStorageConfig {
  readonly connectionString: string;
  readonly poolSize?: number;
}

export function createPostgresStorage(config: PostgresStorageConfig): Storage {
  const pool = new Pool({
    connectionString: config.connectionString,
    max: config.poolSize ?? 10,
  });
  return makeStorage({ kind: 'pool', pool });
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

function makeStorage(executor: Executor): Storage {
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
        // Find running sessions whose heartbeat is older than threshold and
        // mark them as worker_lost atomically. Returns the affected ids.
        const result = await exec(
          executor,
          `UPDATE agent_sessions
             SET state = jsonb_build_object(
                   'kind', 'worker_lost',
                   'lastHeartbeatAt', to_char(heartbeat_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
                 )
           WHERE (state->>'kind') = 'running'
             AND heartbeat_at IS NOT NULL
             AND heartbeat_at < (now() - ($1 || ' milliseconds')::interval)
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
          `INSERT INTO tasks (id, parent_session_id, brief, status)
           VALUES ($1, $2, $3::jsonb, 'pending')
           RETURNING *`,
          [id, input.parentSessionId, JSON.stringify(input.brief)],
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

    upsertWorkspace(_input) {
      return notImplemented('upsertWorkspace');
    },
    getWorkspace(_orgIdValue, _repoIdValue) {
      return notImplemented('getWorkspace');
    },
    createWorkingCopy(_input) {
      return notImplemented('createWorkingCopy');
    },
    destroyWorkingCopy(_id) {
      return notImplemented('destroyWorkingCopy');
    },

    listOrgMemory(_orgIdValue) {
      return notImplemented('listOrgMemory');
    },
    listUserMemory(_orgIdValue, _userIdValue) {
      return notImplemented('listUserMemory');
    },
    appendMemory(_input) {
      return notImplemented('appendMemory');
    },
    removeMemory(_id) {
      return notImplemented('removeMemory');
    },
    appendMemoryDraft(_input) {
      return notImplemented('appendMemoryDraft');
    },
    listMemoryDrafts(_orgIdValue) {
      return notImplemented('listMemoryDrafts');
    },
    promoteMemoryDraft(_id) {
      return notImplemented('promoteMemoryDraft');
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
        return fn(makeStorage(executor));
      }
      const client = await executor.pool.connect();
      try {
        await client.query('BEGIN');
        const txStorage = makeStorage({ kind: 'client', client, pool: executor.pool });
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
