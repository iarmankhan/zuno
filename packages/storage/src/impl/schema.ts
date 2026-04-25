import { sql } from 'drizzle-orm';
import { bigint, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const agentSessions = pgTable('agent_sessions', {
  id: uuid('id').primaryKey(),
  orgId: uuid('org_id').notNull(),
  actorKind: text('actor_kind').notNull(),
  actorId: uuid('actor_id').notNull(),
  parentSessionId: uuid('parent_session_id'),
  workspaceId: uuid('workspace_id'),
  workingCopyId: uuid('working_copy_id'),
  state: jsonb('state').notNull(),
  iterationBudget: integer('iteration_budget').notNull().default(1000),
  iterationsUsed: integer('iterations_used').notNull().default(0),
  tokenBudgetUsd: numeric('token_budget_usd', { precision: 10, scale: 4 }),
  heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  endReason: text('end_reason'),
});

export const messages = pgTable('messages', {
  id: uuid('id').primaryKey(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => agentSessions.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  parts: jsonb('parts').notNull(),
  attachments: jsonb('attachments'),
  tokenCountIn: integer('token_count_in'),
  tokenCountOut: integer('token_count_out'),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
});

export const tasks = pgTable('tasks', {
  id: uuid('id').primaryKey(),
  parentSessionId: uuid('parent_session_id')
    .notNull()
    .references(() => agentSessions.id, { onDelete: 'cascade' }),
  childSessionId: uuid('child_session_id'),
  brief: jsonb('brief').notNull(),
  status: text('status').notNull(),
  artifactPath: text('artifact_path'),
  oneLineNote: text('one_line_note'),
  attemptCount: integer('attempt_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .default(sql`now()`),
  endedAt: timestamp('ended_at', { withTimezone: true }),
});

export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey(),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    sequence: bigint('sequence', { mode: 'number' }).notNull(),
    kind: text('kind').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [uniqueIndex('uq_events_session_sequence').on(t.sessionId, t.sequence)],
);
