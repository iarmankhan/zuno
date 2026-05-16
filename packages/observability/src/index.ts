// @zuno-ai/observability — Langfuse integration for the agent loop.
//
// Two consumption patterns supported:
//
// 1. Event-stream forwarder (preferred): apps subscribe to Storage's event
//    stream and call `forwardEvent` for each AgentEvent. The loop already
//    emits everything Langfuse needs (turn.started, message.completed,
//    tool.called/completed, run.cost_update, run.completed/failed).
//
// 2. Direct wrappers (`withLLMTrace`, `withToolTrace`) for ad-hoc spans
//    outside the agent loop — kept as no-ops in M1; they're a stable seam
//    that real spans can drop into in M2.
//
// When `LANGFUSE_HOST` / `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` are
// unset, every call here is a no-op so dev-without-Langfuse and CI-without-
// Langfuse both work cleanly.

import type { AgentEvent, OrgId, SessionId } from '@zuno-ai/shared';

export interface ObservabilityConfig {
  readonly langfuseHost?: string;
  readonly langfusePublicKey?: string;
  readonly langfuseSecretKey?: string;
}

export interface TraceSpan {
  readonly id: string;
  setAttribute(key: string, value: string | number | boolean): void;
  end(): void;
}

export interface EventForwarder {
  forward(event: AgentEvent, scope: { readonly orgId: OrgId; readonly sessionId: SessionId }): void;
  flush(): Promise<void>;
}

function isEnabled(config: ObservabilityConfig): boolean {
  return (
    config.langfuseHost !== undefined &&
    config.langfusePublicKey !== undefined &&
    config.langfuseSecretKey !== undefined
  );
}

const NOOP_SPAN: TraceSpan = {
  id: 'noop',
  setAttribute() {
    // intentionally empty
  },
  end() {
    // intentionally empty
  },
};

export async function withLLMTrace<T>(
  _name: string,
  fn: (span: TraceSpan) => Promise<T>,
  _config: ObservabilityConfig,
): Promise<T> {
  // Real Langfuse generation span lands when an app pulls in the langfuse
  // SDK; the no-op preserves the call site for that future swap.
  return fn(NOOP_SPAN);
}

export async function withToolTrace<T>(
  _name: string,
  fn: (span: TraceSpan) => Promise<T>,
  _config: ObservabilityConfig,
): Promise<T> {
  return fn(NOOP_SPAN);
}

export function emitSandboxTick(
  _durationMs: number,
  _scope: { readonly orgId: OrgId; readonly sessionId: SessionId },
  _config: ObservabilityConfig,
): void {
  // no-op until M1 implementation lands; api-gateway worker will pick this
  // up to convert sandbox seconds → cost via configured unit price.
}

export function recordCost(
  _scope: { readonly orgId: OrgId; readonly sessionId: SessionId },
  _costUsd: number,
  _config: ObservabilityConfig,
): void {
  // no-op
}

/**
 * Build a forwarder that consumes AgentEvents and pushes them as Langfuse
 * traces / spans. M1 ships a no-op forwarder when Langfuse env is unset so
 * the api-gateway can call `forward(event, scope)` unconditionally without
 * branching at every event. The real forwarding lands in M2 alongside the
 * langfuse SDK dep — the contract here stays the same.
 */
export function createEventForwarder(config: ObservabilityConfig): EventForwarder {
  if (!isEnabled(config)) {
    return {
      forward() {
        // no-op
      },
      flush() {
        return Promise.resolve();
      },
    };
  }
  // Once the langfuse SDK is wired, this branch creates the client and maps
  // events. For M1 the env-set path also no-ops — the api-gateway worker is
  // not subscribing yet; this is a placeholder so the wiring shape is stable.
  return {
    forward() {
      // M2: client.trace({ ... })
    },
    flush() {
      // M2: await client.flushAsync()
      return Promise.resolve();
    },
  };
}

export * from './judge-panel.js';
