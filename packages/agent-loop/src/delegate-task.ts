import { err, ok } from 'neverthrow';
import { z } from 'zod';
import {
  taskId as brandTaskId,
  type Tool,
  type ToolContext,
  type ToolError,
} from '@zuno-ai/shared';
import type { Storage, TaskBrief } from '@zuno-ai/storage/interface';

/**
 * Caps. The default depth is 1 — children cannot dispatch their own children
 * unless a deployment overrides this. Concurrency caps the number of in-flight
 * children per parent at any given moment.
 */
export const DEFAULT_MAX_DEPTH = 1;
export const DEFAULT_CONCURRENCY = 3;

export const DelegateTaskInput = z.object({
  goal: z.string().min(1, 'goal is required'),
  context: z.string().min(1, 'context is required'),
  toolsets: z.array(z.string()).optional(),
  isolated: z.boolean().optional(),
});
export type DelegateTaskInput = z.infer<typeof DelegateTaskInput>;

export const DelegateTaskOutput = z.object({
  taskId: z.string(),
  childSessionId: z.string(),
  status: z.literal('pending'),
});
export type DelegateTaskOutput = z.infer<typeof DelegateTaskOutput>;

const DELEGATE_DESCRIPTION =
  "Dispatch a sub-agent to handle a focused, independent sub-task. The child runs with a fresh conversation, its own task_id, and a restricted toolset. The child shares the parent's working copy unless `isolated=true`. Returns immediately with a pending task; the harness re-enqueues this turn when the child completes, at which point the result will appear as the tool-result with `{ status, artifactPath, oneLineNote }`. Cannot be called recursively (depth=1).";

export interface DelegateTaskDeps {
  readonly storage: Storage;
  readonly maxDepth?: number;
  readonly concurrency?: number;
}

/**
 * Build the `delegate_task` built-in tool. Synchronously creates a child
 * session + task row when invoked; returns a `{ taskId, childSessionId,
 * status: 'pending' }` immediate result. The agent loop's post-dispatch path
 * detects any delegate_task call in the turn and transitions the parent to
 * `waiting_on_children`.
 */
export function makeDelegateTaskTool(
  deps: DelegateTaskDeps,
): Tool<typeof DelegateTaskInput, typeof DelegateTaskOutput> {
  const maxDepth = deps.maxDepth ?? DEFAULT_MAX_DEPTH;
  return {
    name: 'delegate_task',
    description: DELEGATE_DESCRIPTION,
    inputSchema: DelegateTaskInput,
    outputSchema: DelegateTaskOutput,
    async execute(input, ctx) {
      const sessionResult = await deps.storage.getSession(ctx.sessionId);
      if (!sessionResult.isOk()) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `parent session lookup failed: ${JSON.stringify(sessionResult.error)}`,
          retryable: false,
        });
      }
      const parent = sessionResult.value;

      // Depth cap — current session is already a child if it has a parent.
      // M2 default: only top-level sessions can spawn children.
      if (parent.parentSessionId !== null && maxDepth <= 1) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `recursion blocked: depth cap is ${String(maxDepth)} and this session is already a child`,
          retryable: false,
        });
      }

      // Concurrency cap — count in-flight children of the parent.
      const concurrency = deps.concurrency ?? DEFAULT_CONCURRENCY;
      const siblings = await deps.storage.listChildTasks(parent.id);
      if (!siblings.isOk()) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `listChildTasks failed: ${JSON.stringify(siblings.error)}`,
          retryable: true,
        });
      }
      const inFlight = siblings.value.filter(
        (t) => t.status === 'pending' || t.status === 'running',
      ).length;
      if (inFlight >= concurrency) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `concurrency cap reached: ${String(inFlight)} children already in flight (cap=${String(concurrency)})`,
          retryable: false,
        });
      }

      // Create the child session — fresh conversation, parent_session_id set,
      // budget split: half of parent's remaining budget (min 5).
      const remainingBudget = Math.max(5, Math.floor((parent.iterationBudget - parent.iterationsUsed) / 2));
      const child = await deps.storage.createSession({
        orgId: parent.orgId,
        actor: parent.actor,
        parentSessionId: parent.id,
        ...(parent.workspaceId !== null ? { workspaceId: parent.workspaceId } : {}),
        iterationBudget: remainingBudget,
        ...(parent.tokenBudgetUsd !== null ? { tokenBudgetUsd: parent.tokenBudgetUsd } : {}),
      });
      if (!child.isOk()) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `createSession (child) failed: ${JSON.stringify(child.error)}`,
          retryable: true,
        });
      }

      // Seed the child's first user message with goal + context.
      const seedText = `# Goal\n${input.goal}\n\n# Context from parent\n${input.context}`;
      await deps.storage.appendMessage({
        sessionId: child.value.id,
        role: 'user',
        parts: [{ type: 'text', text: seedText }],
      });
      await deps.storage.updateSessionState(child.value.id, { kind: 'running' });

      const brief: TaskBrief = {
        goal: input.goal,
        context: input.context,
        toolsets: input.toolsets ?? [],
        isolated: input.isolated ?? false,
        toolCallId: ctx.toolCallId,
      };
      const task = await deps.storage.createTask({
        parentSessionId: parent.id,
        brief,
        childSessionId: child.value.id,
      });
      if (!task.isOk()) {
        return err<DelegateTaskOutput, ToolError>({
          kind: 'tool_failed',
          toolName: 'delegate_task',
          reason: `createTask failed: ${JSON.stringify(task.error)}`,
          retryable: true,
        });
      }

      // Dispatch event — the worker / observability layer picks this up.
      await deps.storage.appendEvent({
        sessionId: parent.id,
        event: {
          kind: 'agent.subagent.dispatched',
          payload: { childSessionId: child.value.id, brief: input.goal },
        },
      });

      return ok<DelegateTaskOutput, ToolError>({
        taskId: String(task.value.id),
        childSessionId: String(child.value.id),
        status: 'pending',
      });
    },
  };
}

/**
 * Helper for the loop's post-dispatch scan: extract the TaskIds of any
 * delegate_task calls that were dispatched this turn. Each call's result
 * payload includes a `taskId` string we can re-brand. Non-delegate results
 * are ignored.
 */
export function extractDelegatedTaskIds(
  toolCalls: ReadonlyArray<{ readonly toolName: string; readonly result: unknown }>,
): readonly ReturnType<typeof brandTaskId>[] {
  const out: ReturnType<typeof brandTaskId>[] = [];
  for (const tc of toolCalls) {
    if (tc.toolName !== 'delegate_task') continue;
    if (tc.result === null || typeof tc.result !== 'object') continue;
    const taskIdRaw = readField(tc.result, 'taskId');
    if (typeof taskIdRaw === 'string') out.push(brandTaskId(taskIdRaw));
  }
  return out;
}

function readField(o: unknown, key: string): unknown {
  if (o === null || typeof o !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(o, key) ? Reflect.get(o, key) : undefined;
}

/**
 * Re-export-compatible: the user-only ToolContext shape that delegate_task
 * needs. (No code uses this — kept for documentation.)
 */
export type DelegateTaskContext = ToolContext;
