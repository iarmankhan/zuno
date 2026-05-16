import { describe, expect, it } from 'vitest';
import { orgId, sessionId } from '@zuno-ai/shared';
import {
  createEventForwarder,
  emitSandboxTick,
  recordCost,
  withLLMTrace,
  withToolTrace,
} from './index.js';

const SCOPE = {
  orgId: orgId('00000000-0000-7000-8000-000000000001'),
  sessionId: sessionId('00000000-0000-7000-8000-000000000002'),
};

describe('@zuno-ai/observability M1', () => {
  describe('disabled (no Langfuse env)', () => {
    const config = {};

    it('createEventForwarder returns a no-op forwarder', async () => {
      const fwd = createEventForwarder(config);
      // No throw, no side effect.
      fwd.forward({ kind: 'agent.turn.started', payload: { turnIndex: 0 } }, SCOPE);
      await fwd.flush();
      expect(true).toBe(true);
    });

    it('withLLMTrace and withToolTrace pass the no-op span through to fn', async () => {
      const r = await withLLMTrace('test', (span) => Promise.resolve(span.id), config);
      expect(r).toBe('noop');
      const r2 = await withToolTrace('test', (span) => Promise.resolve(span.id), config);
      expect(r2).toBe('noop');
    });

    it('emitSandboxTick / recordCost are silent', () => {
      emitSandboxTick(123, SCOPE, config);
      recordCost(SCOPE, 0.42, config);
      expect(true).toBe(true);
    });
  });

  describe('enabled (Langfuse env set)', () => {
    const config = {
      langfuseHost: 'http://localhost:3001',
      langfusePublicKey: 'pk_test',
      langfuseSecretKey: 'sk_test',
    };

    it('createEventForwarder returns a forwarder with the same contract (forward + flush)', async () => {
      const fwd = createEventForwarder(config);
      // M1 wires the contract; real Langfuse forwarding lands in M2.
      fwd.forward({ kind: 'agent.turn.started', payload: { turnIndex: 1 } }, SCOPE);
      await fwd.flush();
      expect(true).toBe(true);
    });
  });
});
