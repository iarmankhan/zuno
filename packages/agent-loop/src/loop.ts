import { err, ok, type Result } from 'neverthrow';
import {
  messageId as brandMessageId,
  sessionId as brandSessionId,
  userId as brandUserId,
  type AgentEvent,
  type SessionId,
} from '@zuno-ai/shared';

const SERVICE_ACCOUNT_USER_SENTINEL = brandUserId('00000000-0000-0000-0000-000000000000');
import { type AgentLoopDeps } from './deps.js';
import { Budget, type BudgetState } from './budget.js';
import { compactIfNeeded, splitSession } from './compaction.js';
import { composeTools } from './compose-tools.js';
import { extractDelegatedTaskIds } from './delegate-task.js';
import { notifyParentOfChildTerminal, resumeFromChildren } from './loop-resume.js';
import { callModel } from './model.js';
import {
  buildAiSdkToolRegistry,
  buildToolContext,
  loadAlwaysLoadedSkillsBlock,
  loadModelMessages,
  loadSession,
  SYSTEM_PROMPT,
} from './loop-context.js';
import { dispatchAndPersistToolCalls } from './loop-dispatch.js';
import { buildAssistantParts, type PendingToolCall } from './message-parts.js';
import { ensureWorkspaceReady } from './provision.js';

const TURN_MAX_OUTPUT_TOKENS = 4096;
const MAX_EMPTY_MODEL_ATTEMPTS = 3;
import { classifyStreamError, forceDestroyOnFailure, markFailed } from './stream-error.js';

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
      if (stateKind === 'waiting_on_children') {
        const resume = await resumeFromChildren(
          deps.storage,
          session,
          session.state.childIds,
        );
        if (resume.kind === 'still_waiting') {
          // Children not all terminal yet — yield without consuming an iteration.
          return ok({
            outcome: { kind: 'waiting' },
            budget: snapshotIdleBudget(session),
          });
        }
        if (resume.kind === 'storage_failed') {
          return err({ kind: 'storage_failed', reason: resume.reason });
        }
        // proceed: state has been flipped to running; fall through to the
        // normal turn flow.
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
      const rawMessages = await loadModelMessages(deps.storage, input.sessionId);
      const compaction = await compactIfNeeded(
        deps.model,
        rawMessages,
        deps.tokenAdapter !== undefined ? { tokenAdapter: deps.tokenAdapter } : {},
        ac.signal,
      );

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
        await deps.storage.appendEvent({
          sessionId: input.sessionId,
          event: {
            kind: 'agent.run.split',
            payload: {
              parentSessionId: input.sessionId,
              childSessionId: split.value.newSessionId,
              summary: compaction.summary,
            },
          },
        });
        await deps.storage.updateSessionState(input.sessionId, { kind: 'completed' });
        return ok({
          outcome: { kind: 'split', newSessionId: split.value.newSessionId },
          budget: budget.snapshot(),
        });
      }

      const messages = compaction.kind === 'compacted' ? compaction.messages : rawMessages;
      const skillScope = {
        orgId: session.orgId,
        userId:
          session.actor.kind === 'user'
            ? session.actor.userId
            : SERVICE_ACCOUNT_USER_SENTINEL,
        repoId: null,
      };
      const alwaysLoadedBlock = await loadAlwaysLoadedSkillsBlock(deps.skills, skillScope);
      const baseSystemMessages: { readonly role: 'system'; readonly content: string }[] = [
        { role: 'system', content: deps.systemPrompt ?? SYSTEM_PROMPT },
      ];
      if (alwaysLoadedBlock.length > 0) {
        baseSystemMessages.push({ role: 'system', content: alwaysLoadedBlock });
      }
      // Memory layer 1 (#29): the provider returns its frozen-snapshot
      // <memory-context> block keyed by sessionId. First call per session
      // hits storage; subsequent calls return cached so the prefix cache
      // stays warm. Empty string when there are no entries.
      const memoryScope = {
        orgId: session.orgId,
        userId: session.actor.kind === 'user' ? session.actor.userId : null,
        sessionId: input.sessionId,
      };
      const memoryR = await deps.memory.buildSystemPromptBlock(memoryScope);
      if (memoryR.isOk() && memoryR.value.length > 0) {
        baseSystemMessages.push({ role: 'system', content: memoryR.value });
      }
      const systemMessages = isGraceTurn
        ? [
            ...baseSystemMessages,
            {
              role: 'system' as const,
              content:
                'You have exhausted your iteration budget. This is your final turn — summarize what is done, then stop.',
            },
            ...messages,
          ]
        : [...baseSystemMessages, ...messages];

      const tools = composeTools(deps);
      const toolRegistry = buildAiSdkToolRegistry(tools);
      const toolCtx = buildToolContext(session, ac.signal);

      let accumulatedText = '';
      let pendingToolCalls: PendingToolCall[] = [];
      let tokensIn = 0;
      let tokensOut = 0;
      for (let emptyAttempt = 0; emptyAttempt < MAX_EMPTY_MODEL_ATTEMPTS; emptyAttempt += 1) {
        const attemptMessages =
          emptyAttempt === 0
            ? systemMessages
            : [
                ...baseSystemMessages,
                {
                  role: 'system' as const,
                  content:
                    'Your previous reply was empty. On this turn, either answer directly with text or call the tool you need. Do not return an empty response.',
                },
                ...messages,
              ];

        let modelResult;
        try {
          modelResult = await callModel(deps.model, attemptMessages, toolRegistry, {
            signal: ac.signal,
            maxTokens: TURN_MAX_OUTPUT_TOKENS,
          });
        } catch (e) {
          const detail = e instanceof Error ? e.message : String(e);
          const reason = classifyStreamError(detail);
          await markFailed(deps, input.sessionId, reason, `model call failed: ${detail}`);
          return ok({ outcome: { kind: 'failed', reason }, budget: budget.snapshot() });
        }

        accumulatedText = '';
        pendingToolCalls = [];
        try {
          for await (const part of modelResult.fullStream) {
            if (part.type === 'text-start') {
              await deps.storage.appendEvent({
                sessionId: input.sessionId,
                event: {
                  kind: 'agent.message.text_start',
                  payload: { turnIndex, textPartId: part.id },
                },
              });
            } else if (part.type === 'text-delta') {
              accumulatedText += part.text;
              await deps.storage.appendEvent({
                sessionId: input.sessionId,
                event: {
                  kind: 'agent.message.token',
                  payload: { turnIndex, textPartId: part.id, delta: part.text },
                },
              });
            } else if (part.type === 'text-end') {
              await deps.storage.appendEvent({
                sessionId: input.sessionId,
                event: {
                  kind: 'agent.message.text_end',
                  payload: { turnIndex, textPartId: part.id },
                },
              });
            } else if (part.type === 'tool-call') {
              pendingToolCalls.push({
                toolCallId: part.toolCallId,
                toolName: part.toolName,
                args: part.input,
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
        tokensIn += usage.inputTokens ?? 0;
        tokensOut += usage.outputTokens ?? 0;

        if (pendingToolCalls.length > 0 || accumulatedText.trim().length > 0) break;

        if (emptyAttempt < MAX_EMPTY_MODEL_ATTEMPTS - 1) {
          await deps.storage.appendEvent({
            sessionId: input.sessionId,
            event: {
              kind: 'agent.run.warning',
              payload: {
                reason: 'model returned an empty assistant turn; retrying the same turn',
                retryEligible: true,
              },
            },
          });
          console.warn(
            `[zuno/agent-loop] empty assistant turn session=${String(input.sessionId)}; retrying attempt ${String(emptyAttempt + 2)}/${String(MAX_EMPTY_MODEL_ATTEMPTS)}`,
          );
          continue;
        }

        await markFailed(
          deps,
          input.sessionId,
          'model_failed',
          `model returned an empty assistant turn ${String(MAX_EMPTY_MODEL_ATTEMPTS)} times`,
        );
        return ok({ outcome: { kind: 'failed', reason: 'model_empty_output' }, budget: budget.snapshot() });
      }

      budget.recordTokens(tokensIn, tokensOut);

      // Emit a cost_update event so observability (Langfuse forwarder, cost
      // dashboard) can pick it up off the event stream without coupling to
      // the loop. Sandbox seconds are emitted by the worker per-bash exec.
      await deps.storage.appendEvent({
        sessionId: input.sessionId,
        event: {
          kind: 'agent.run.cost_update',
          payload: {
            totalUsd: 0,
            tokensIn,
            tokensOut,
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
          text: accumulatedText,
        },
      };
      await deps.storage.appendEvent({ sessionId: input.sessionId, event: completedEvent });

      let dispatched: ReadonlyArray<{
        readonly toolCallId: string;
        readonly toolName: string;
        readonly args: unknown;
        readonly status: 'ok' | 'error';
        readonly result: unknown;
      }> = [];
      if (pendingToolCalls.length > 0) {
        dispatched = await dispatchAndPersistToolCalls({
          storage: deps.storage,
          sessionId: input.sessionId,
          messageId,
          tools,
          toolCtx,
          initialParts: parts,
          toolCalls: pendingToolCalls,
          // Lazy-provision callback (#50). Fires only for SANDBOX_TOOLS
          // when the session has no working copy yet — pure-LLM turns
          // (greetings, reasoning, …) skip this entirely. The session
          // row is re-read here so we transition out of whatever state
          // it's in: 'none' → fresh, 'idle' → flip to active, …
          ensureWorkspace: async () => {
            const fresh = await deps.storage.getSession(input.sessionId);
            if (!fresh.isOk()) {
              return { ok: false, reason: `getSession failed: ${JSON.stringify(fresh.error)}` };
            }
            const ensured = await ensureWorkspaceReady(deps, fresh.value);
            if (!ensured.isOk()) return { ok: false, reason: ensured.error.reason };
            return { ok: true, workingCopyId: ensured.value.workingCopyId };
          },
        });
      }

      budget.consumeIteration();
      await deps.storage.setSessionIterations(input.sessionId, budget.snapshot().iterationsUsed);
      // Bump last_activity_at on every turn boundary — drives the
      // lifecycle janitor's idle-timeout transitions (#51).
      await deps.storage.touchActivity(input.sessionId);

      // Sub-agent dispatch: if any successful delegate_task call landed this
      // turn, transition to waiting_on_children and yield. The worker
      // re-enqueues the parent when all children flip terminal.
      const delegatedTaskIds = extractDelegatedTaskIds(
        dispatched.filter((d) => d.status === 'ok'),
      );
      if (delegatedTaskIds.length > 0) {
        await deps.storage.updateSessionState(input.sessionId, {
          kind: 'waiting_on_children',
          childIds: delegatedTaskIds,
        });
        await deps.storage.appendEvent({
          sessionId: input.sessionId,
          event: {
            kind: 'agent.run.waiting_on_children',
            payload: {
              childSessionIds: dispatched
                .filter((d) => d.toolName === 'delegate_task' && d.status === 'ok')
                .map((d) => extractChildSessionId(d.result))
                .filter((id): id is SessionId => id !== null),
            },
          },
        });
        return ok({ outcome: { kind: 'waiting' }, budget: budget.snapshot() });
      }

      if (isGraceTurn) {
        await deps.storage.updateSessionState(input.sessionId, {
          kind: 'failed',
          reason: 'budget_exhausted',
        });
        await deps.storage.appendEvent({
          sessionId: input.sessionId,
          event: { kind: 'agent.run.failed', payload: { reason: 'budget_exhausted', retryEligible: false } },
        });
        await notifyParentOfChildTerminal(
          deps.storage,
          input.sessionId,
          'failed',
          null,
          'budget_exhausted',
        );
        await forceDestroyOnFailure(deps, input.sessionId);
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
        await notifyParentOfChildTerminal(
          deps.storage,
          input.sessionId,
          'completed',
          null,
          accumulatedText.length > 0 ? accumulatedText.slice(0, 200) : 'completed',
        );
        // Successful completion does NOT destroy the working copy (#51).
        // Set workspace_state to 'idle' so the lifecycle janitor's
        // idle-timeout countdown begins; multi-turn threads keep using
        // the same WC until the janitor pauses/archives/destroys it.
        // Only the failure paths (markFailed + budget-exhausted) call
        // forceDestroyOnFailure directly.
        const fresh = await deps.storage.getSession(input.sessionId);
        if (fresh.isOk() && fresh.value.workingCopyId !== null) {
          await deps.storage.setWorkspaceState(input.sessionId, 'idle');
          await deps.storage.touchActivity(input.sessionId);
        }
        return ok({ outcome: { kind: 'done' }, budget: budget.snapshot() });
      }

      return ok({ outcome: { kind: 'continue' }, budget: budget.snapshot() });
    },
  };
}

function snapshotIdleBudget(session: {
  readonly iterationsUsed: number;
  readonly iterationBudget: number;
  readonly tokenBudgetUsd: number | null;
}): BudgetState {
  return {
    iterationsUsed: session.iterationsUsed,
    iterationLimit: session.iterationBudget,
    tokensInUsed: 0,
    tokensOutUsed: 0,
    tokenBudgetUsd: session.tokenBudgetUsd,
    costUsdSoFar: 0,
  };
}

function extractChildSessionId(result: unknown): SessionId | null {
  if (result === null || typeof result !== 'object') return null;
  if (!Object.prototype.hasOwnProperty.call(result, 'childSessionId')) return null;
  const v: unknown = Reflect.get(result, 'childSessionId');
  return typeof v === 'string' ? brandSessionId(v) : null;
}

export { classifyStreamError } from './stream-error.js';
