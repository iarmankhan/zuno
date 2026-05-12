import type { SessionId, MessageId } from './ids.js';
import type { Actor, FailureReason } from './events.js';

/**
 * Registry of Zuno-specific custom data parts that ride the AI SDK v6
 * UIMessage stream wire as `data-zuno-*` chunks.
 *
 * Public API surface: this is what FE / CLI / chat-bot-glue consumers
 * import to type-check their handling of Zuno-domain signals.
 *
 * The wire shape of each entry is the v6 `DataUIMessageChunk` envelope:
 *   { type: 'data-zuno-<key>', data: <ZunoDataParts['key']>, transient?: boolean }
 */
/**
 * `type` (not `interface`) so the registry satisfies AI SDK's
 * `UIDataTypes = Record<string, unknown>` constraint without an explicit
 * index signature.
 */
export type ZunoDataParts = {
  readonly 'zuno-subagent-dispatched': {
    readonly childSessionId: SessionId;
    readonly brief: string;
  };
  readonly 'zuno-subagent-completed': {
    readonly childSessionId: SessionId;
    readonly status: 'ok' | 'failed';
    readonly artifactPath: string | null;
    readonly oneLineNote: string;
  };
  readonly 'zuno-plan-updated': {
    readonly planPath: string;
    readonly checkboxesDone: number;
    readonly checkboxesTotal: number;
  };
  readonly 'zuno-waiting-on-children': {
    readonly childSessionIds: readonly SessionId[];
  };
  /**
   * Non-fatal warning. Does NOT use the v6 `error` chunk — that would
   * terminate the stream. The FE renders these as inline notices.
   */
  readonly 'zuno-warning': {
    readonly reason: string;
    readonly retryEligible: boolean;
  };
  readonly 'zuno-cost-update': {
    readonly totalUsd: number;
    readonly tokensIn: number;
    readonly tokensOut: number;
    readonly sandboxSeconds: number;
  };
  readonly 'zuno-run-split': {
    readonly parentSessionId: SessionId;
    readonly childSessionId: SessionId;
    readonly summary: string;
  };
};

/**
 * Metadata payload on the v6 `start` chunk. Carries the inbound run
 * context the FE needs before the first content part arrives.
 */
export interface ZunoStartMetadata {
  readonly actor: Actor;
  readonly promptPreview: string;
  readonly parentSessionId?: SessionId;
}

/**
 * Metadata payload on the v6 `finish` chunk. Carries the terminal
 * artifacts produced by the run.
 */
export interface ZunoFinishMetadata {
  readonly finalMessageId: MessageId;
  readonly artifacts: readonly string[];
}

/**
 * `agent.run.failed.reason` shape that the FE sees as `error.errorText`.
 * Re-exported from events.ts so consumers don't have to import both.
 */
export type ZunoFailureReason = FailureReason;
