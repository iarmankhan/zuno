import { err, ok, type Result } from 'neverthrow';
import type { CoreMessage, LanguageModelV1 } from 'ai';
import type { Session, Storage } from '@zuno/storage/interface';
import type { SessionId } from '@zuno/shared';
import { generateOnce } from './model.js';

export const COMPACTION_THRESHOLD = 0.75;
export const RECENT_MESSAGES_KEPT = 20;
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
const COMPACTION_MAX_TOKENS = 600;

const COMPACTION_PROMPT = `You are summarizing earlier turns of a coding-agent session so the agent can continue with bounded context.
Summarize the messages below in fewer than 500 tokens. Preserve, in order of priority:
1. file paths touched and what changed in each
2. shell/test commands run and their outcomes
3. decisions made and the reasoning behind them
4. errors encountered and whether they were resolved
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
 * Heuristic token estimator. We don't ship a tokenizer in M1; the AI SDK
 * doesn't expose one for the active model either. ~4 chars per token is a
 * decent first-order estimate for English + code; the threshold has slack to
 * absorb the inaccuracy.
 */
export function estimateMessageTokens(messages: readonly CoreMessage[]): number {
  let total = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') {
      total += approxTokens(m.content);
    } else {
      for (const part of m.content) {
        if ('text' in part && typeof part.text === 'string') {
          total += approxTokens(part.text);
        } else {
          try {
            total += approxTokens(JSON.stringify(part));
          } catch {
            total += 50;
          }
        }
      }
    }
    total += 4;
  }
  return total;
}

function approxTokens(s: string): number {
  return Math.ceil(s.length / 4);
}

export interface CompactionLimits {
  readonly contextWindowTokens?: number;
  readonly recentMessagesKept?: number;
  readonly threshold?: number;
}

export type CompactionOutcome =
  | { readonly kind: 'no_change'; readonly messages: readonly CoreMessage[] }
  | {
      readonly kind: 'compacted';
      readonly messages: readonly CoreMessage[];
      readonly summary: string;
      readonly compactedCount: number;
    }
  | {
      readonly kind: 'split_required';
      readonly summary: string;
      readonly recentMessages: readonly CoreMessage[];
    };

/**
 * Decide whether the given messages exceed the compaction threshold; if so,
 * call a summarization LLM on the older portion and return the rewritten
 * message list. If even (summary + recent) is still over threshold, return
 * `split_required` so the caller can spawn a child session.
 */
export async function compactIfNeeded(
  model: LanguageModelV1,
  messages: readonly CoreMessage[],
  limits: CompactionLimits,
  signal: AbortSignal,
): Promise<CompactionOutcome> {
  const recentN = limits.recentMessagesKept ?? RECENT_MESSAGES_KEPT;
  const threshold = limits.threshold ?? COMPACTION_THRESHOLD;
  const ctxTokens = limits.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const limit = ctxTokens * threshold;

  const tokens = estimateMessageTokens(messages);
  if (tokens < limit) return { kind: 'no_change', messages };
  if (messages.length <= recentN) return { kind: 'no_change', messages };

  const older = messages.slice(0, messages.length - recentN);
  const recent = messages.slice(messages.length - recentN);

  const summaryReq: CoreMessage[] = [
    { role: 'system', content: COMPACTION_PROMPT },
    ...older,
  ];

  const summary = await generateOnce(
    model,
    summaryReq,
    { signal, maxTokens: COMPACTION_MAX_TOKENS },
  );

  const summaryMessage: CoreMessage = {
    role: 'system',
    content: `Earlier in this session: ${summary.text}`,
  };
  const compactedMessages: CoreMessage[] = [summaryMessage, ...recent];

  if (estimateMessageTokens(compactedMessages) >= limit) {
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
