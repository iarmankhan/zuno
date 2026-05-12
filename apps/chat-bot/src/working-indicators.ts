import type { Adapter } from 'chat';

export interface WorkingIndicatorEntry {
  readonly threadId: string;
  readonly sessionId: string;
  readonly messageId: string;
  readonly emoji: string;
}

interface LoggerLike {
  warn(message: string): void;
}

interface ReactionTargetThread {
  readonly id: string;
  readonly adapter?: Pick<Adapter, 'addReaction' | 'removeReaction'>;
}

interface ReactionTargetMessage {
  readonly id: string;
}

export class InMemoryWorkingIndicatorStore {
  private readonly entries = new Map<string, WorkingIndicatorEntry>();

  get(key: string): WorkingIndicatorEntry | undefined {
    return this.entries.get(key);
  }

  set(key: string, entry: WorkingIndicatorEntry): void {
    this.entries.set(key, entry);
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  size(): number {
    return this.entries.size;
  }
}

export function workingIndicatorKey(threadId: string, sessionId: string): string {
  return `slack:${threadId}:${sessionId}`;
}

export async function markWorkingIndicator(args: {
  readonly store: InMemoryWorkingIndicatorStore;
  readonly thread: ReactionTargetThread;
  readonly message: ReactionTargetMessage;
  readonly sessionId: string;
  readonly emoji: string;
  readonly logger?: LoggerLike;
}): Promise<boolean> {
  const key = workingIndicatorKey(args.thread.id, args.sessionId);
  await clearWorkingIndicator({ store: args.store, thread: args.thread, sessionId: args.sessionId, logger: args.logger });
  if (!(await addReaction(args.thread, args.message.id, args.emoji, args.logger))) return false;
  rememberWorkingIndicator({
    store: args.store,
    threadId: args.thread.id,
    sessionId: args.sessionId,
    messageId: args.message.id,
    emoji: args.emoji,
  });
  return true;
}

export async function addWorkingReaction(args: {
  readonly thread: ReactionTargetThread;
  readonly message: ReactionTargetMessage;
  readonly emoji: string;
  readonly logger?: LoggerLike;
}): Promise<boolean> {
  return addReaction(args.thread, args.message.id, args.emoji, args.logger);
}

export async function removeWorkingReaction(args: {
  readonly thread: ReactionTargetThread;
  readonly message: ReactionTargetMessage;
  readonly emoji: string;
  readonly logger?: LoggerLike;
}): Promise<boolean> {
  return removeReaction(args.thread, args.message.id, args.emoji, args.logger);
}

export function rememberWorkingIndicator(args: {
  readonly store: InMemoryWorkingIndicatorStore;
  readonly threadId: string;
  readonly sessionId: string;
  readonly messageId: string;
  readonly emoji: string;
}): void {
  args.store.set(workingIndicatorKey(args.threadId, args.sessionId), {
    threadId: args.threadId,
    sessionId: args.sessionId,
    messageId: args.messageId,
    emoji: args.emoji,
  });
}

export async function clearWorkingIndicator(args: {
  readonly store: InMemoryWorkingIndicatorStore;
  readonly thread: ReactionTargetThread;
  readonly sessionId: string;
  readonly logger?: LoggerLike;
}): Promise<boolean> {
  const key = workingIndicatorKey(args.thread.id, args.sessionId);
  const entry = args.store.get(key);
  if (entry === undefined) return false;
  args.store.delete(key);
  return removeReaction(args.thread, entry.messageId, entry.emoji, args.logger);
}

async function addReaction(
  thread: ReactionTargetThread,
  messageId: string,
  emoji: string,
  logger?: LoggerLike,
): Promise<boolean> {
  const adapter = thread.adapter;
  if (adapter === undefined || messageId.length === 0) return false;
  try {
    await adapter.addReaction(thread.id, messageId, emoji);
    return true;
  } catch (e) {
    logger?.warn(`working-indicator addReaction failed: ${stringifyError(e)}`);
    return false;
  }
}

async function removeReaction(
  thread: ReactionTargetThread,
  messageId: string,
  emoji: string,
  logger?: LoggerLike,
): Promise<boolean> {
  const adapter = thread.adapter;
  if (adapter === undefined || messageId.length === 0) return false;
  try {
    await adapter.removeReaction(thread.id, messageId, emoji);
    return true;
  } catch (e) {
    logger?.warn(`working-indicator removeReaction failed: ${stringifyError(e)}`);
    return false;
  }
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
