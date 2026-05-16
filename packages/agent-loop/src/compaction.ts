import { err, ok, type Result } from 'neverthrow';
import type { LanguageModel, ModelMessage } from 'ai';
import type { Session, Storage } from '@zuno-ai/storage/interface';
import type { SessionId } from '@zuno-ai/shared';
import { generateOnce } from './model.js';
import {
  estimateMessageTokensHeuristic,
  heuristicTokenAdapter,
  type TokenAdapter,
} from './token-adapter.js';

export const COMPACTION_THRESHOLD = 0.75;
export const RECENT_MESSAGES_KEPT = 20;
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
const COMPACTION_MAX_TOKENS = 600;

const COMPACTION_PROMPT = `You are summarizing earlier turns of an agent session so the agent can continue with bounded context. Sessions can be coding work, research, ops, writing, or anything else the agent has been asked to do — preserve whatever artifacts and decisions matter for THIS session, not just code.
Summarize the messages below in fewer than 500 tokens. Preserve, in order of priority:
1. concrete artifacts produced (file paths, written content, fetched data) and what's in each
2. external actions taken (shell/test commands, fetches, sub-agent dispatches) and their outcomes
3. decisions made and the reasoning behind them
4. errors or blockers encountered and whether they were resolved
Keep it terse and factual. No preamble, no headers, no commentary about the summary itself.`;

export interface CompactionDecision {
  readonly compact: boolean;
  readonly currentTokens: number;
  readonly maxTokens: number;
}

export function decideCompaction(currentTokens: number, maxTokens: number): CompactionDecision {
  return {
    compact: currentTokens / maxTokens >= COMPACTION_THRESHOLD,
    currentTokens,
    maxTokens,
  };
}

/**
 * Re-export of the heuristic estimator. Kept for back-compat — new code
 * should pass a `TokenAdapter` via `CompactionLimits.tokenAdapter` and
 * call `tokenAdapter.count(messages)`.
 */
export const estimateMessageTokens = estimateMessageTokensHeuristic;

export interface CompactionLimits {
  /**
   * Source of token counts + the active model's context window. When unset,
   * a heuristic adapter (4 chars/token, 200k window) is used. The
   * composition root is responsible for plugging a real tokenizer here.
   */
  readonly tokenAdapter?: TokenAdapter;
  /** Override the adapter's context window. Mostly useful in tests. */
  readonly contextWindowTokens?: number;
  readonly recentMessagesKept?: number;
  readonly threshold?: number;
}

export type CompactionOutcome =
  | { readonly kind: 'no_change'; readonly messages: readonly ModelMessage[] }
  | {
      readonly kind: 'compacted';
      readonly messages: readonly ModelMessage[];
      readonly summary: string;
      readonly compactedCount: number;
    }
  | {
      readonly kind: 'split_required';
      readonly summary: string;
      readonly recentMessages: readonly ModelMessage[];
    };

/**
 * Decide whether the given messages exceed the compaction threshold; if so,
 * call a summarization LLM on the older portion and return the rewritten
 * message list. If even (summary + recent) is still over threshold, return
 * `split_required` so the caller can spawn a child session.
 */
export async function compactIfNeeded(
  model: LanguageModel,
  messages: readonly ModelMessage[],
  limits: CompactionLimits,
  signal: AbortSignal,
): Promise<CompactionOutcome> {
  const recentN = limits.recentMessagesKept ?? RECENT_MESSAGES_KEPT;
  const threshold = limits.threshold ?? COMPACTION_THRESHOLD;
  const adapter = limits.tokenAdapter ?? heuristicTokenAdapter();
  const ctxTokens = limits.contextWindowTokens ?? adapter.contextWindowTokens;
  const limit = ctxTokens * threshold;

  const tokens = adapter.count(messages);
  if (tokens < limit) return { kind: 'no_change', messages };
  if (messages.length <= recentN) return { kind: 'no_change', messages };

  const older = messages.slice(0, messages.length - recentN);
  const recent = messages.slice(messages.length - recentN);

  const summaryReq: ModelMessage[] = [
    { role: 'system', content: COMPACTION_PROMPT },
    ...older,
  ];

  const summary = await generateOnce(
    model,
    summaryReq,
    { signal, maxTokens: COMPACTION_MAX_TOKENS },
  );

  const summaryMessage: ModelMessage = {
    role: 'system',
    content: `Earlier in this session: ${summary.text}`,
  };
  const compactedMessages: ModelMessage[] = [summaryMessage, ...recent];

  if (adapter.count(compactedMessages) >= limit) {
    return { kind: 'split_required', summary: summary.text, recentMessages: recent };
  }

  return {
    kind: 'compacted',
    messages: compactedMessages,
    summary: summary.text,
    compactedCount: older.length,
  };
}

export interface SplitSessionInput {
  readonly storage: Storage;
  readonly parent: Session;
  readonly summary: string;
}

export interface SplitSessionOutput {
  readonly newSessionId: SessionId;
}

export type SplitSessionError = {
  readonly kind: 'storage_failed';
  readonly reason: string;
};

/**
 * Spawn a child session that inherits the parent's actor + workspace, with the
 * earlier-session summary seeded as the first user message. The parent stays
 * intact (compacted messages are not deleted from storage); the child carries
 * forward whatever iteration budget is left.
 */
export async function splitSession(
  input: SplitSessionInput,
): Promise<Result<SplitSessionOutput, SplitSessionError>> {
  const remainingBudget = Math.max(
    1,
    input.parent.iterationBudget - input.parent.iterationsUsed,
  );
  const created = await input.storage.createSession({
    orgId: input.parent.orgId,
    actor: input.parent.actor,
    parentSessionId: input.parent.id,
    ...(input.parent.workspaceId !== null ? { workspaceId: input.parent.workspaceId } : {}),
    iterationBudget: remainingBudget,
    ...(input.parent.tokenBudgetUsd !== null ? { tokenBudgetUsd: input.parent.tokenBudgetUsd } : {}),
  });
  if (!created.isOk()) {
    return err({ kind: 'storage_failed', reason: JSON.stringify(created.error) });
  }

  const seedText = `Continuing from session ${input.parent.id}; the earlier turns have been summarized:\n\n${input.summary}\n\nResume the task from here.`;
  const appended = await input.storage.appendMessage({
    sessionId: created.value.id,
    role: 'user',
    parts: [{ type: 'text', text: seedText }],
  });
  if (!appended.isOk()) {
    return err({ kind: 'storage_failed', reason: JSON.stringify(appended.error) });
  }

  const transition = await input.storage.updateSessionState(created.value.id, {
    kind: 'running',
  });
  if (!transition.isOk()) {
    return err({ kind: 'storage_failed', reason: JSON.stringify(transition.error) });
  }

  return ok({ newSessionId: created.value.id });
}
