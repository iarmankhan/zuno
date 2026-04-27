import { sql } from 'drizzle-orm';
import {
  bigint,
  customType,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; default: false }>({
  dataType() {
    return 'bytea';
  },
});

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

export const workspaces = pgTable(
  'workspaces',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    sandboxKind: text('sandbox_kind').notNull(),
    sandboxRef: text('sandbox_ref').notNull(),
    baseSnapshot: text('base_snapshot'),
    status: text('status').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('uq_workspaces_org_kind').on(t.orgId, t.sandboxKind)],
);

export const workingCopies = pgTable(
  'working_copies',
  {
    id: uuid('id').primaryKey(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id').notNull(),
    sandboxRef: text('sandbox_ref').notNull(),
    branchName: text('branch_name').notNull(),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    destroyedAt: timestamp('destroyed_at', { withTimezone: true }),
  },
  (t) => [index('idx_working_copies_session').on(t.sessionId)],
);

export const userMemoryEntries = pgTable(
  'user_memory_entries',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    userId: uuid('user_id').notNull(),
    content: text('content').notNull(),
    charCount: integer('char_count').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [index('idx_user_memory_user').on(t.orgId, t.userId)],
);

export const orgMemoryEntries = pgTable(
  'org_memory_entries',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    content: text('content').notNull(),
    charCount: integer('char_count').notNull(),
    source: text('source').notNull(),
    createdByUserId: uuid('created_by_user_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [index('idx_org_memory_org').on(t.orgId)],
);

export const orgMemoryDrafts = pgTable(
  'org_memory_drafts',
  {
    id: uuid('id').primaryKey(),
    orgId: uuid('org_id').notNull(),
    draftKind: text('draft_kind').notNull(),
    proposedContent: text('proposed_content').notNull(),
    sourceSessionId: uuid('source_session_id').references(() => agentSessions.id, {
      onDelete: 'set null',
    }),
    status: text('status').notNull(),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    promotedToId: uuid('promoted_to_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
  },
  (t) => [index('idx_drafts_org_status').on(t.orgId, t.status)],
);

export const orgSecrets = pgTable(
  'org_secrets',
  {
    orgId: uuid('org_id').notNull(),
    name: text('name').notNull(),
    valueEncrypted: bytea('value_encrypted').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    createdBy: uuid('created_by').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .default(sql`now()`),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.name] }),
    index('idx_org_secrets_active')
      .on(t.orgId)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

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
