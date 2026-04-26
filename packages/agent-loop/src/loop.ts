import { err, ok, type Result } from 'neverthrow';
import {
  messageId as brandMessageId,
  type AgentEvent,
  type FailureReason,
  type SessionId,
} from '@zuno/shared';
import type { AgentLoopDeps } from './deps.js';
import { Budget, type BudgetState } from './budget.js';
import { compactIfNeeded, splitSession } from './compaction.js';
import { createBuiltinTools } from './built-in-tools.js';
import { callModel } from './model.js';
import {
  buildAiSdkToolRegistry,
  buildToolContext,
  loadCoreMessages,
  loadSession,
  SYSTEM_PROMPT,
} from './loop-context.js';
import {
  buildAssistantParts,
  dispatchAndPersistToolCalls,
  type PendingToolCall,
} from './loop-dispatch.js';

export interface RunTurnInput {
  readonly sessionId: SessionId;
}

export type TurnOutcome =
  | { readonly kind: 'continue' }
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'split'; readonly newSessionId: SessionId };

export interface RunTurnOutput {
  readonly outcome: TurnOutcome;
  readonly budget: BudgetState;
}

export type TurnError =
  | { readonly kind: 'session_not_found'; readonly sessionId: SessionId }
  | { readonly kind: 'invalid_state'; readonly reason: string }
  | { readonly kind: 'storage_failed'; readonly reason: string };

export interface AgentLoop {
  runTurn(input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>>;
}

export function createAgentLoop(deps: AgentLoopDeps): AgentLoop {
  return {
    async runTurn(input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>> {
      const session = await loadSession(deps.storage, input.sessionId);
      if (session === null) return err({ kind: 'session_not_found', sessionId: input.sessionId });

      const stateKind = session.state.kind;
      if (stateKind === 'completed' || stateKind === 'failed') {
        return err({ kind: 'invalid_state', reason: `session already ${stateKind}` });
      }
      if (stateKind === 'pending' || stateKind === 'worker_lost') {
        await deps.storage.updateSessionState(input.sessionId, { kind: 'running' });
      }

      const budget = new Budget({
        iterationsUsed: session.iterationsUsed,
        iterationLimit: session.iterationBudget,
        tokensInUsed: 0,
        tokensOutUsed: 0,
        tokenBudgetUsd: session.tokenBudgetUsd,
        costUsdSoFar: 0,
      });

      await deps.storage.setHeartbeat(input.sessionId, new Date());

      const turnIndex = budget.snapshot().iterationsUsed;
      await deps.storage.appendEvent({
        sessionId: input.sessionId,
        event: { kind: 'agent.turn.started', payload: { turnIndex } },
      });

      const isGraceTurn = budget.iterationsExhausted();

      const ac = new AbortController();
      const rawMessages = await loadCoreMessages(deps.storage, input.sessionId);
      const compaction = await compactIfNeeded(deps.model, rawMessages, {}, ac.signal);

      if (compaction.kind === 'split_required') {
        const split = await splitSession({
          storage: deps.storage,
          parent: session,
          summary: compaction.summary,
        });
        if (!split.isOk()) {
          await markFailed(
            deps,
            input.sessionId,
            'context_overflow_unrecoverable',
            `session split failed: ${split.error.reason}`,
          );
          return ok({
            outcome: { kind: 'failed', reason: 'context_overflow_unrecoverable' },
            budget: budget.snapshot(),
          });
        }
        await deps.storage.updateSessionState(input.sessionId, { kind: 'completed' });
        return ok({
          outcome: { kind: 'split', newSessionId: split.value.newSessionId },
          budget: budget.snapshot(),
        });
      }

      const messages = compaction.kind === 'compacted' ? compaction.messages : rawMessages;
      const systemMessages = isGraceTurn
        ? [
            { role: 'system' as const, content: SYSTEM_PROMPT },
            {
              role: 'system' as const,
              content:
                'You have exhausted your iteration budget. This is your final turn — summarize what is done, then stop.',
            },
            ...messages,
          ]
        : [{ role: 'system' as const, content: SYSTEM_PROMPT }, ...messages];

      const tools = createBuiltinTools(deps.sandbox, deps.skills);
      const toolRegistry = buildAiSdkToolRegistry(tools);
      const toolCtx = buildToolContext(session, ac.signal);

      let modelResult;
      try {
        modelResult = await callModel(deps.model, systemMessages, toolRegistry, { signal: ac.signal });
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        const reason = classifyStreamError(detail);
        await markFailed(deps, input.sessionId, reason, `model call failed: ${detail}`);
        return ok({ outcome: { kind: 'failed', reason }, budget: budget.snapshot() });
      }

      let accumulatedText = '';
      const pendingToolCalls: PendingToolCall[] = [];
      try {
        for await (const part of modelResult.fullStream) {
          if (part.type === 'text-delta') {
            accumulatedText += part.textDelta;
          } else if (part.type === 'tool-call') {
            pendingToolCalls.push({
              toolCallId: part.toolCallId,
              toolName: part.toolName,
              args: part.args,
            });
          } else if (part.type === 'error') {
            const detail = part.error instanceof Error ? part.error.message : String(part.error);
            const reason = classifyStreamError(detail);
            await markFailed(deps, input.sessionId, reason, `stream error: ${detail}`);
            return ok({ outcome: { kind: 'failed', reason }, budget: budget.snapshot() });
          }
        }
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        const reason = classifyStreamError(detail);
        await markFailed(deps, input.sessionId, reason, `stream consume failed: ${detail}`);
        return ok({ outcome: { kind: 'failed', reason }, budget: budget.snapshot() });
      }

      const usage = await modelResult.usage;
      budget.recordTokens(usage.promptTokens, usage.completionTokens);

      // Emit a cost_update event so observability (Langfuse forwarder, cost
      // dashboard) can pick it up off the event stream without coupling to
      // the loop. Sandbox seconds are emitted by the worker per-bash exec.
      await deps.storage.appendEvent({
        sessionId: input.sessionId,
        event: {
          kind: 'agent.run.cost_update',
          payload: {
            totalUsd: 0,
            tokensIn: usage.promptTokens,
            tokensOut: usage.completionTokens,
            sandboxSeconds: 0,
          },
        },
      });

      const parts = buildAssistantParts(accumulatedText, pendingToolCalls);
      const appended = await deps.storage.appendMessage({
        sessionId: input.sessionId,
        role: 'assistant',
        parts,
      });
      if (!appended.isOk()) {
        return err({ kind: 'storage_failed', reason: JSON.stringify(appended.error) });
      }
      const messageId = brandMessageId(appended.value.id);

      const completedEvent: AgentEvent = {
        kind: 'agent.message.completed',
        payload: {
          messageId,
          role: 'assistant',
          contentSummary:
            accumulatedText.length > 200 ? accumulatedText.slice(0, 200) + '...' : accumulatedText,
        },
      };
      await deps.storage.appendEvent({ sessionId: input.sessionId, event: completedEvent });

      if (pendingToolCalls.length > 0) {
        await dispatchAndPersistToolCalls({
          storage: deps.storage,
          sessionId: input.sessionId,
          messageId,
          tools,
          toolCtx,
          initialParts: parts,
          toolCalls: pendingToolCalls,
        });
      }

      budget.consumeIteration();
      await deps.storage.setSessionIterations(input.sessionId, budget.snapshot().iterationsUsed);

      if (isGraceTurn) {
        await deps.storage.updateSessionState(input.sessionId, {
          kind: 'failed',
          reason: 'budget_exhausted',
        });
        await deps.storage.appendEvent({
          sessionId: input.sessionId,
          event: { kind: 'agent.run.failed', payload: { reason: 'budget_exhausted', retryEligible: false } },
        });
        return ok({ outcome: { kind: 'failed', reason: 'budget_exhausted' }, budget: budget.snapshot() });
      }

      if (pendingToolCalls.length === 0) {
        await deps.storage.updateSessionState(input.sessionId, { kind: 'completed' });
        await deps.storage.appendEvent({
          sessionId: input.sessionId,
          event: {
            kind: 'agent.run.completed',
            payload: { finalMessageId: messageId, artifacts: [] },
          },
        });
        return ok({ outcome: { kind: 'done' }, budget: budget.snapshot() });
      }

      return ok({ outcome: { kind: 'continue' }, budget: budget.snapshot() });
    },
  };
}

async function markFailed(
  deps: AgentLoopDeps,
  sessionId: SessionId,
  reason: FailureReason,
  detail: string,
): Promise<void> {
  await deps.storage.updateSessionState(sessionId, { kind: 'failed', reason: detail });
  await deps.storage.appendEvent({
    sessionId,
    event: {
      kind: 'agent.run.failed',
      payload: { reason, retryEligible: isRetryable(reason) },
    },
  });
}

function isRetryable(reason: FailureReason): boolean {
  return reason === 'rate_limited' || reason === 'auth_rotation_pending';
}

/**
 * Map a free-form error message to a FailureReason. We sniff well-known
 * Anthropic error shapes (rate-limit / billing) before falling back to
 * `model_failed`. The original message still lands in agent_sessions.end_reason
 * for debugging via the `detail` parameter.
 */
export function classifyStreamError(message: string): FailureReason {
  const m = message.toLowerCase();
  if (m.includes('rate limit') || m.includes('rate_limit') || m.includes('429') || m.includes('too many requests')) {
    return 'rate_limited';
  }
  if (m.includes('billing') || m.includes('credit balance') || m.includes('quota exceeded')) {
    return 'billing_exhausted';
  }
  if (
    m.includes('401') ||
    ((m.includes('auth') || m.includes('api key') || m.includes('api_key')) &&
      (m.includes('expired') || m.includes('revoked') || m.includes('invalid')))
  ) {
    return 'auth_revoked';
  }
  if (m.includes('context length') || m.includes('context window') || m.includes('maximum context')) {
    return 'context_overflow_unrecoverable';
  }
  return 'model_failed';
}
