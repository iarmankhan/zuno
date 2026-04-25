import type { OrgId, SessionId } from '@zuno/shared';

export interface ObservabilityConfig {
  readonly langfuseHost: string;
  readonly langfusePublicKey: string;
  readonly langfuseSecretKey: string;
}

export interface TraceSpan {
  readonly id: string;
  setAttribute(key: string, value: string | number | boolean): void;
  end(): void;
}

export async function withLLMTrace<T>(
  _name: string,
  fn: (span: TraceSpan) => Promise<T>,
  _config: ObservabilityConfig,
): Promise<T> {
  const noop: TraceSpan = {
    id: 'noop',
    setAttribute() {
      // noop until M1 implementation lands
    },
    end() {
      // noop
    },
  };
  return fn(noop);
}

export async function withToolTrace<T>(
  _name: string,
  fn: (span: TraceSpan) => Promise<T>,
  _config: ObservabilityConfig,
): Promise<T> {
  const noop: TraceSpan = {
    id: 'noop',
    setAttribute() {
      // noop
    },
    end() {
      // noop
    },
  };
  return fn(noop);
}

export function emitSandboxTick(
  _durationMs: number,
  _scope: { readonly orgId: OrgId; readonly sessionId: SessionId },
  _config: ObservabilityConfig,
): void {
  // noop until M1 implementation lands
}

export function recordCost(
  _scope: { readonly orgId: OrgId; readonly sessionId: SessionId },
  _costUsd: number,
  _config: ObservabilityConfig,
): void {
  // noop
}
