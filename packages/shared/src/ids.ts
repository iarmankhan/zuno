import { v7 as uuidv7 } from 'uuid';

declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };

export type UserId = Brand<string, 'UserId'>;
export type OrgId = Brand<string, 'OrgId'>;
export type SessionId = Brand<string, 'SessionId'>;
export type TaskId = Brand<string, 'TaskId'>;
export type WorkspaceId = Brand<string, 'WorkspaceId'>;
export type WorkingCopyId = Brand<string, 'WorkingCopyId'>;
export type MessageId = Brand<string, 'MessageId'>;
export type ScheduleId = Brand<string, 'ScheduleId'>;
export type ServiceAccountId = Brand<string, 'ServiceAccountId'>;
export type RepoId = Brand<string, 'RepoId'>;
export type SkillId = Brand<string, 'SkillId'>;
export type MemoryEntryId = Brand<string, 'MemoryEntryId'>;
export type MemoryDraftId = Brand<string, 'MemoryDraftId'>;
export type SnapshotId = Brand<string, 'SnapshotId'>;

export type EventSequence = Brand<number, 'EventSequence'>;

export const userId = (s: string): UserId => s as UserId;
export const orgId = (s: string): OrgId => s as OrgId;
export const sessionId = (s: string): SessionId => s as SessionId;
export const taskId = (s: string): TaskId => s as TaskId;
export const workspaceId = (s: string): WorkspaceId => s as WorkspaceId;
export const workingCopyId = (s: string): WorkingCopyId => s as WorkingCopyId;
export const messageId = (s: string): MessageId => s as MessageId;
export const scheduleId = (s: string): ScheduleId => s as ScheduleId;
export const serviceAccountId = (s: string): ServiceAccountId => s as ServiceAccountId;
export const repoId = (s: string): RepoId => s as RepoId;
export const skillId = (s: string): SkillId => s as SkillId;
export const memoryEntryId = (s: string): MemoryEntryId => s as MemoryEntryId;
export const memoryDraftId = (s: string): MemoryDraftId => s as MemoryDraftId;
export const snapshotId = (s: string): SnapshotId => s as SnapshotId;
export const eventSequence = (n: number): EventSequence => n as EventSequence;

export const newId = (): string => uuidv7();
