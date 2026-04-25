import { Pool, type PoolClient } from 'pg';
import { err, ok, type Result } from 'neverthrow';
import { newId, type MessageId, type SessionId, type UserId } from '@zuno/shared';
import type {
  AppendMessageInput,
  CreateSessionInput,
  ListOpts,
  Message,
  Session,
  SessionState,
  Storage,
  StorageError,
  UIMessagePart,
} from '../interface/index.js';
import {
  actorToRow,
  parseAttachments,
  parseUIMessageParts,
  rowToMessage,
  rowToSession,
  sessionStateToJson,
} from './mappers.js';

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

    setHeartbeat(_id, _at) {
      return notImplemented('setHeartbeat');
    },
    reapStaleSessions(_thresholdMs) {
      return notImplemented('reapStaleSessions');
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

    createTask(_input) {
      return notImplemented('createTask');
    },
    getTask(_id) {
      return notImplemented('getTask');
    },
    listChildTasks(_parentSessionId) {
      return notImplemented('listChildTasks');
    },
    updateTaskStatus(_id, _status) {
      return notImplemented('updateTaskStatus');
    },

    appendEvent(_input) {
      return notImplemented('appendEvent');
    },
    getEvents(_sessionIdValue, _after) {
      return notImplemented('getEvents');
    },
    subscribeEvents(_sessionIdValue, _after) {
      return notImplemented('subscribeEvents');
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
