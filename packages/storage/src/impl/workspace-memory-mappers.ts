import { z } from 'zod';
import {
  memoryDraftId,
  memoryEntryId,
  orgId,
  repoId,
  sessionId,
  userId,
  workingCopyId,
  workspaceId,
} from '@zuno/shared';
import type {
  MemoryDraft,
  MemoryEntry,
  Workspace,
  WorkingCopy,
} from '../interface/index.js';

const WorkspaceStatusSchema = z.enum(['warming', 'ready', 'degraded', 'destroyed']);
const WorkingCopyStatusSchema = z.enum(['active', 'paused', 'destroyed']);
const MemorySourceSchema = z.enum(['admin', 'promoted_draft', 'user']);
const DraftKindSchema = z.enum(['memory', 'skill']);
const DraftStatusSchema = z.enum(['pending', 'approved', 'rejected']);

const WorkspaceRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  // repo_id is nullable since the M2 walk-back; new rows leave it null.
  repo_id: z.string().uuid().nullable(),
  sandbox_kind: z.string(),
  sandbox_ref: z.string(),
  base_snapshot: z.string().nullable(),
  status: WorkspaceStatusSchema,
  last_used_at: z.date(),
  created_at: z.date(),
});

export function rowToWorkspace(row: unknown): Workspace {
  const r = WorkspaceRowSchema.parse(row);
  return {
    id: workspaceId(r.id),
    orgId: orgId(r.org_id),
    repoId: r.repo_id !== null ? repoId(r.repo_id) : null,
    sandboxKind: r.sandbox_kind,
    sandboxRef: r.sandbox_ref,
    baseSnapshot: r.base_snapshot,
    status: r.status,
    lastUsedAt: r.last_used_at,
    createdAt: r.created_at,
  };
}

const WorkingCopyRowSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  session_id: z.string().uuid(),
  sandbox_ref: z.string(),
  branch_name: z.string(),
  status: WorkingCopyStatusSchema,
  created_at: z.date(),
  destroyed_at: z.date().nullable(),
});

export function rowToWorkingCopy(row: unknown): WorkingCopy {
  const r = WorkingCopyRowSchema.parse(row);
  return {
    id: workingCopyId(r.id),
    workspaceId: workspaceId(r.workspace_id),
    sessionId: sessionId(r.session_id),
    sandboxRef: r.sandbox_ref,
    branchName: r.branch_name,
    status: r.status,
    createdAt: r.created_at,
    destroyedAt: r.destroyed_at,
  };
}

const UserMemoryRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  user_id: z.string().uuid(),
  content: z.string(),
  char_count: z.number().int(),
  created_at: z.date(),
  updated_at: z.date(),
});

export function rowToUserMemoryEntry(row: unknown): MemoryEntry {
  const r = UserMemoryRowSchema.parse(row);
  return {
    id: memoryEntryId(r.id),
    orgId: orgId(r.org_id),
    userId: userId(r.user_id),
    content: r.content,
    charCount: r.char_count,
    source: 'user',
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const OrgMemoryRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  content: z.string(),
  char_count: z.number().int(),
  source: z.enum(['admin', 'promoted_draft']),
  created_by_user_id: z.string().uuid().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});

export function rowToOrgMemoryEntry(row: unknown): MemoryEntry {
  const r = OrgMemoryRowSchema.parse(row);
  return {
    id: memoryEntryId(r.id),
    orgId: orgId(r.org_id),
    userId: null,
    content: r.content,
    charCount: r.char_count,
    source: r.source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const MemoryDraftRowSchema = z.object({
  id: z.string().uuid(),
  org_id: z.string().uuid(),
  draft_kind: DraftKindSchema,
  proposed_content: z.string(),
  source_session_id: z.string().uuid().nullable(),
  status: DraftStatusSchema,
  created_at: z.date(),
});

export function rowToMemoryDraft(row: unknown): MemoryDraft {
  const r = MemoryDraftRowSchema.parse(row);
  return {
    id: memoryDraftId(r.id),
    orgId: orgId(r.org_id),
    draftKind: r.draft_kind,
    proposedContent: r.proposed_content,
    sourceSessionId: r.source_session_id !== null ? sessionId(r.source_session_id) : null,
    status: r.status,
    createdAt: r.created_at,
  };
}

export { MemorySourceSchema, WorkspaceStatusSchema, WorkingCopyStatusSchema };
