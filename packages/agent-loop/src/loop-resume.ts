import { ok, type Result } from 'neverthrow';
import type { Storage, UIMessagePart, Task, Session } from '@zuno/storage/interface';
import { messageId as brandMessageId, type SessionId, type TaskId } from '@zuno/shared';

/**
 * Parent-resume flow: when a session in `waiting_on_children` state runs a
 * turn, check whether all children listed in `state.childIds` are terminal.
 * If yes:
 *   - flip the most-recent assistant message's `delegate_task` tool-invocations
 *     from 'call'/'result-pending' to 'result' with the final per-child outcome
 *   - transition session state to 'running' so the rest of runTurn proceeds
 * If no: return early-yield so runTurn skips this iteration.
 */

export type ResumeOutcome =
  | { readonly kind: 'proceed' }
  | { readonly kind: 'still_waiting' }
  | { readonly kind: 'storage_failed'; readonly reason: string };

export async function resumeFromChildren(
  storage: Storage,
  session: Session,
  childIds: readonly TaskId[],
): Promise<ResumeOutcome> {
  const tasks: Task[] = [];
  for (const tid of childIds) {
    const r = await storage.getTask(tid);
    if (!r.isOk()) return { kind: 'storage_failed', reason: JSON.stringify(r.error) };
    tasks.push(r.value);
  }
  const allTerminal = tasks.every(
    (t) => t.status === 'completed' || t.status === 'failed' || t.status === 'cancelled',
  );
  if (!allTerminal) return { kind: 'still_waiting' };

  // Find the most-recent assistant message and flip its delegate_task
  // tool-invocations to 'result' with the final outcome per child.
  const messages = await storage.getMessages(session.id);
  if (!messages.isOk()) return { kind: 'storage_failed', reason: JSON.stringify(messages.error) };
  const assistantWithDelegations = findLatestAssistantWithDelegations(messages.value, tasks);
  if (assistantWithDelegations !== null) {
    const updated = flipDelegationParts(assistantWithDelegations.parts, tasks);
    await storage.updateMessageParts(brandMessageId(assistantWithDelegations.id), updated);
  }

  // Emit per-child completion events so observability picks them up.
  for (const t of tasks) {
    await storage.appendEvent({
      sessionId: session.id,
      event: {
        kind: 'agent.subagent.completed',
        payload: {
          childSessionId: t.childSessionId ?? session.id,
          status: t.status === 'completed' ? 'ok' : 'failed',
          artifactPath: t.artifactPath,
          oneLineNote: t.oneLineNote ?? '',
        },
      },
    });
  }

  await storage.updateSessionState(session.id, { kind: 'running' });
  return { kind: 'proceed' };
}

interface AssistantSlice {
  readonly id: string;
  readonly parts: readonly UIMessagePart[];
}

function findLatestAssistantWithDelegations(
  messages: ReadonlyArray<{ readonly id: string; readonly role: string; readonly parts: readonly UIMessagePart[] }>,
  tasks: readonly Task[],
): AssistantSlice | null {
  const targetIds = new Set(tasks.map((t) => t.brief.toolCallId));
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m === undefined) continue;
    if (m.role !== 'assistant') continue;
    const hasMatch = m.parts.some(
      (p) => p.type === 'tool-invocation' && targetIds.has(p.toolInvocation.toolCallId),
    );
    if (hasMatch) return { id: m.id, parts: m.parts };
  }
  return null;
}

function flipDelegationParts(
  prevParts: readonly UIMessagePart[],
  tasks: readonly Task[],
): readonly UIMessagePart[] {
  const byToolCall = new Map<string, Task>();
  for (const t of tasks) byToolCall.set(t.brief.toolCallId, t);
  return prevParts.map((p) => {
    if (p.type !== 'tool-invocation') return p;
    const inv = p.toolInvocation;
    const task = byToolCall.get(inv.toolCallId);
    if (task === undefined) return p;
    return {
      type: 'tool-invocation',
      toolInvocation: {
        state: 'result',
        toolCallId: inv.toolCallId,
        toolName: inv.toolName,
        args: inv.args,
        result: {
          taskId: String(task.id),
          childSessionId: task.childSessionId !== null ? String(task.childSessionId) : null,
          status: task.status,
          artifactPath: task.artifactPath,
          oneLineNote: task.oneLineNote,
        },
      },
    };
  });
}

/**
 * Child-terminal hook: called whenever the loop terminal-flips a session.
 * If the session is a child task, finalize the task row, then check siblings.
 * If all sibling tasks are terminal, flip the parent session back to running
 * so the worker picks it up on the next tick.
 */
export async function notifyParentOfChildTerminal(
  storage: Storage,
  childSessionId: SessionId,
  terminalStatus: 'completed' | 'failed' | 'cancelled',
  artifactPath: string | null,
  oneLineNote: string | null,
): Promise<Result<void, { reason: string }>> {
  const taskResult = await storage.findTaskByChildSession(childSessionId);
  if (!taskResult.isOk() || taskResult.value === null) {
    // Not a child of any task — nothing to do. (Top-level sessions reach this
    // path too; that's fine.)
    return ok(undefined);
  }
  const task = taskResult.value;
  const completion = await storage.completeTask(task.id, {
    status: terminalStatus,
    artifactPath,
    oneLineNote,
  });
  if (!completion.isOk()) {
    return ok(undefined);
  }
  const siblings = await storage.listChildTasks(task.parentSessionId);
  if (!siblings.isOk()) return ok(undefined);
  const allTerminal = siblings.value.every(
    (s) => s.status === 'completed' || s.status === 'failed' || s.status === 'cancelled',
  );
  if (allTerminal) {
    // Flip parent back to running so worker re-enqueues.
    await storage.updateSessionState(task.parentSessionId, { kind: 'running' });
  }
  return ok(undefined);
}
