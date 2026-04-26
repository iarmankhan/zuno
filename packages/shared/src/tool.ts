import type { z } from 'zod';
import type { Result } from 'neverthrow';
import type { OrgId, SessionId, UserId, WorkingCopyId } from './ids.js';

export interface ToolContext {
  readonly orgId: OrgId;
  readonly sessionId: SessionId;
  readonly actor:
    | { readonly kind: 'user'; readonly userId: UserId }
    | { readonly kind: 'service_account'; readonly serviceAccountId: string };
  readonly workingCopyId: WorkingCopyId | null;
  readonly signal: AbortSignal;
  /**
   * The tool-call-id assigned by the model for this invocation. Most tools
   * ignore it; `delegate_task` uses it to link child tasks back to the
   * parent's tool-invocation part for the resume flow.
   */
  readonly toolCallId: string;
}

export interface ToolError {
  readonly kind: 'tool_failed';
  readonly toolName: string;
  readonly reason: string;
  readonly retryable: boolean;
}

export interface Tool<TIn extends z.ZodTypeAny = z.ZodTypeAny, TOut extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: TIn;
  readonly outputSchema: TOut;
  execute(input: z.infer<TIn>, ctx: ToolContext): Promise<Result<z.infer<TOut>, ToolError>>;
}
