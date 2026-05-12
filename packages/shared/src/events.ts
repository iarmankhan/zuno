import type { MessageId, SessionId, UserId, ServiceAccountId } from './ids.js';

export type Actor =
  | { readonly kind: 'user'; readonly userId: UserId }
  | { readonly kind: 'service_account'; readonly serviceAccountId: ServiceAccountId };

export type FailureReason =
  | 'budget_exhausted'
  | 'rate_limited'
  | 'billing_exhausted'
  | 'model_failed'
  | 'sandbox_unrecoverable'
  | 'auth_revoked'
  | 'auth_rotation_pending'
  | 'context_overflow_unrecoverable'
  | 'cancelled_by_user'
  | 'cancelled_by_admin'
  | 'unknown';

export type AgentEvent =
  | {
      readonly kind: 'agent.run.created';
      readonly payload: { readonly actor: Actor; readonly promptPreview: string; readonly parentSessionId?: SessionId };
    }
  | { readonly kind: 'agent.turn.started'; readonly payload: { readonly turnIndex: number } }
  | {
      readonly kind: 'agent.message.text_start';
      readonly payload: { readonly turnIndex: number; readonly textPartId: string };
    }
  | {
      readonly kind: 'agent.message.token';
      readonly payload: { readonly turnIndex: number; readonly textPartId: string; readonly delta: string };
    }
  | {
      readonly kind: 'agent.message.text_end';
      readonly payload: { readonly turnIndex: number; readonly textPartId: string };
    }
  | {
      readonly kind: 'agent.message.completed';
      readonly payload: { readonly messageId: MessageId; readonly role: 'assistant'; readonly text: string };
    }
  | {
      readonly kind: 'agent.tool.called';
      readonly payload: {
        readonly toolCallId: string;
        readonly tool: string;
        readonly argsSummary: string;
        readonly input?: unknown;
      };
    }
  | {
      readonly kind: 'agent.tool.completed';
      readonly payload: {
        readonly toolCallId: string;
        readonly status: 'ok' | 'error';
        readonly summary: string;
        readonly output?: unknown;
      };
    }
  | {
      readonly kind: 'agent.subagent.dispatched';
      readonly payload: { readonly childSessionId: SessionId; readonly brief: string };
    }
  | {
      readonly kind: 'agent.subagent.completed';
      readonly payload: {
        readonly childSessionId: SessionId;
        readonly status: 'ok' | 'failed';
        readonly artifactPath: string | null;
        readonly oneLineNote: string;
      };
    }
  | {
      readonly kind: 'agent.plan.updated';
      readonly payload: { readonly planPath: string; readonly checkboxesDone: number; readonly checkboxesTotal: number };
    }
  | {
      readonly kind: 'agent.run.waiting_on_children';
      readonly payload: { readonly childSessionIds: readonly SessionId[] };
    }
  | { readonly kind: 'agent.run.warning'; readonly payload: { readonly reason: string; readonly retryEligible: boolean } }
  | {
      readonly kind: 'agent.run.cost_update';
      readonly payload: {
        readonly totalUsd: number;
        readonly tokensIn: number;
        readonly tokensOut: number;
        readonly sandboxSeconds: number;
      };
    }
  | {
      readonly kind: 'agent.run.completed';
      readonly payload: { readonly finalMessageId: MessageId; readonly artifacts: readonly string[] };
    }
  | {
      readonly kind: 'agent.run.split';
      readonly payload: {
        readonly parentSessionId: SessionId;
        readonly childSessionId: SessionId;
        readonly summary: string;
      };
    }
  | {
      readonly kind: 'agent.run.failed';
      readonly payload: { readonly reason: FailureReason; readonly retryEligible: boolean };
    }
  /**
   * Sandbox lifecycle telemetry (#51). Emitted by the agent loop +
   * lifecycle janitor with timing data for createWorkingCopy /
   * pauseWorkingCopy / resumeWorkingCopy / archiveWorkingCopy /
   * restoreFromArchive / destroyWorkingCopy. Chat surfaces ignore
   * these (UI noise); they're for observability + populating
   * `docs/sandbox-daytona-fitness.md` with measured numbers.
   */
  | {
      readonly kind: 'agent.run.lifecycle';
      readonly payload: {
        readonly op:
          | 'createWorkingCopy'
          | 'pauseWorkingCopy'
          | 'resumeWorkingCopy'
          | 'archiveWorkingCopy'
          | 'restoreFromArchive'
          | 'destroyWorkingCopy';
        readonly durationMs: number;
        readonly success: boolean;
      };
    };

export type AgentEventKind = AgentEvent['kind'];
