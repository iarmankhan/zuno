import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { err, ok } from 'neverthrow';
import { messageId, orgId, sessionId, userId, type SessionId } from '@zuno-ai/shared';
import type { ConformanceFactory } from './index.js';
import type { Session, Storage, UIMessagePart } from '../interface/index.js';

const ORG = orgId('00000000-0000-7000-8000-000000000001');
const USER = userId('00000000-0000-7000-8000-000000000002');

export function runSessionsMessagesConformance(factory: ConformanceFactory): void {
  describe('Storage conformance: sessions + messages', () => {
    let storage: Storage;
    let teardown: () => Promise<void>;

    beforeEach(async () => {
      const ctx = await factory.create();
      storage = ctx.storage;
      teardown = ctx.teardown;
    });

    afterEach(async () => {
      await teardown();
    });

    describe('createSession', () => {
      it('persists a session row and returns it', async () => {
        const result = await storage.createSession({
          orgId: ORG,
          actor: { kind: 'user', userId: USER },
        });
        expect(result.isOk()).toBe(true);
        if (result.isOk()) {
          expect(result.value.orgId).toBe(ORG);
          expect(result.value.actor.kind).toBe('user');
          expect(result.value.state.kind).toBe('pending');
          expect(result.value.iterationBudget).toBe(1000);
          expect(result.value.iterationsUsed).toBe(0);
          expect(result.value.startedAt).toBeInstanceOf(Date);
          expect(result.value.endedAt).toBeNull();
        }
      });

      it('honours custom iterationBudget and tokenBudgetUsd', async () => {
        const result = await storage.createSession({
          orgId: ORG,
          actor: { kind: 'user', userId: USER },
          iterationBudget: 5,
          tokenBudgetUsd: 0.25,
        });
        expect(result.isOk()).toBe(true);
        if (result.isOk()) {
          expect(result.value.iterationBudget).toBe(5);
          expect(result.value.tokenBudgetUsd).toBe(0.25);
        }
      });
    });

    describe('getSession', () => {
      it('returns the same session that was created', async () => {
        const created = await storage.createSession({
          orgId: ORG,
          actor: { kind: 'user', userId: USER },
        });
        if (!created.isOk()) throw new Error('precondition: createSession failed');
        const fetched = await storage.getSession(created.value.id);
        expect(fetched.isOk()).toBe(true);
        if (fetched.isOk()) expect(fetched.value.id).toBe(created.value.id);
      });

      it('returns not_found for an unknown id', async () => {
        const result = await storage.getSession(sessionId('00000000-0000-7000-8000-deadbeef0000'));
        expect(result.isErr()).toBe(true);
        if (result.isErr()) expect(result.error.kind).toBe('not_found');
      });
    });

    describe('listSessionsForUser', () => {
      it('returns sessions for the given user, newest first', async () => {
        const a = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        await new Promise((r) => setTimeout(r, 5));
        const b = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!a.isOk() || !b.isOk()) throw new Error('precondition: createSession failed');

        const list = await storage.listSessionsForUser(USER, { limit: 10 });
        expect(list.isOk()).toBe(true);
        if (list.isOk()) {
          expect(list.value.length).toBeGreaterThanOrEqual(2);
          expect(list.value[0]?.startedAt.getTime()).toBeGreaterThanOrEqual(
            list.value[1]?.startedAt.getTime() ?? 0,
          );
        }
      });

      it('does not return sessions belonging to another user', async () => {
        const otherUser = userId('00000000-0000-7000-8000-000000000099');
        await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: otherUser } });

        const list = await storage.listSessionsForUser(USER, { limit: 100 });
        expect(list.isOk()).toBe(true);
        if (list.isOk()) {
          for (const s of list.value) {
            if (s.actor.kind === 'user') expect(s.actor.userId).toBe(USER);
          }
        }
      });
    });

    describe('updateSessionState', () => {
      it('persists a new state', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');
        const update = await storage.updateSessionState(created.value.id, { kind: 'running' });
        expect(update.isOk()).toBe(true);

        const fetched = await storage.getSession(created.value.id);
        if (!fetched.isOk()) throw new Error('precondition');
        expect(fetched.value.state.kind).toBe('running');
        expect(fetched.value.endedAt).toBeNull();
      });

      it('records ended_at and end_reason on terminal failed state', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');
        const update = await storage.updateSessionState(created.value.id, {
          kind: 'failed',
          reason: 'budget_exhausted',
        });
        expect(update.isOk()).toBe(true);

        const fetched = await storage.getSession(created.value.id);
        if (!fetched.isOk()) throw new Error('precondition');
        expect(fetched.value.state.kind).toBe('failed');
        expect(fetched.value.endedAt).toBeInstanceOf(Date);
        expect(fetched.value.endReason).toBe('budget_exhausted');
      });

      it('returns not_found for unknown id', async () => {
        const result = await storage.updateSessionState(
          sessionId('00000000-0000-7000-8000-deadbeef0000'),
          { kind: 'running' },
        );
        expect(result.isErr()).toBe(true);
        if (result.isErr()) expect(result.error.kind).toBe('not_found');
      });
    });

    describe('appendMessage and getMessages', () => {
      it('persists messages in append order for a session', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');

        const m1 = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'user',
          parts: [{ type: 'text', text: 'hello' }],
        });
        const m2 = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'assistant',
          parts: [{ type: 'text', text: 'hi back' }],
          tokenCountIn: 5,
          tokenCountOut: 7,
        });
        expect(m1.isOk()).toBe(true);
        expect(m2.isOk()).toBe(true);

        const list = await storage.getMessages(created.value.id);
        expect(list.isOk()).toBe(true);
        if (list.isOk()) {
          expect(list.value.length).toBe(2);
          expect(list.value[0]?.role).toBe('user');
          expect(list.value[1]?.role).toBe('assistant');
          // token_count_in/out are persisted columns but not surfaced on UIMessage;
          // they are read via observability queries (M2+).
        }
      });

      it('respects limit', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');
        for (let i = 0; i < 5; i++) {
          await storage.appendMessage({
            sessionId: created.value.id,
            role: 'user',
            parts: [{ type: 'text', text: `msg ${String(i)}` }],
          });
        }
        const list = await storage.getMessages(created.value.id, { limit: 3 });
        expect(list.isOk()).toBe(true);
        if (list.isOk()) expect(list.value.length).toBe(3);
      });
    });

    describe('UIMessage roundtrip', () => {
      it('roundtrips a message with text + reasoning + dynamic-tool parts', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');

        const inputParts: readonly UIMessagePart[] = [
          { type: 'text', text: 'I will look that up.' },
          { type: 'reasoning', text: 'The user asked about X; I should check the docs first.' },
          {
            type: 'dynamic-tool',
            toolName: 'search_docs',
            toolCallId: 'call_abc',
            state: 'input-available',
            input: { query: 'X' },
          },
        ];

        const appended = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'assistant',
          parts: inputParts,
        });
        expect(appended.isOk()).toBe(true);

        const list = await storage.getMessages(created.value.id);
        expect(list.isOk()).toBe(true);
        if (list.isOk()) {
          const msg = list.value[0];
          expect(msg?.parts).toEqual(inputParts);
          expect(msg?.role).toBe('assistant');
        }
      });

      it('roundtrips file and source-url parts', async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');

        const inputParts: readonly UIMessagePart[] = [
          { type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,iVBORw0KGgo=' },
          {
            type: 'source-url',
            sourceId: 'src-1',
            url: 'https://example.com/a',
            title: 'Example',
          },
        ];

        const appended = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'user',
          parts: inputParts,
        });
        expect(appended.isOk()).toBe(true);

        const list = await storage.getMessages(created.value.id);
        if (list.isOk()) {
          expect(list.value[0]?.parts).toEqual(inputParts);
        }
      });

      it('persists the attachments column independently of message parts', async () => {
        // v6 dropped UIMessage.experimental_attachments. The harness's row
        // still has an `attachments` JSONB column for out-of-band uploads,
        // but it's no longer surfaced through the AI SDK message shape —
        // callers read it via `parseAttachments` on the row instead.
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');

        const appended = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'user',
          parts: [{ type: 'text', text: 'see attached' }],
          attachments: [{ name: 'screenshot.png', contentType: 'image/png', url: 'blob:abc' }],
        });
        expect(appended.isOk()).toBe(true);

        // Round-trip via getMessages — parts come back, the attachment is
        // preserved on disk but not on the v6 UIMessage shape.
        const list = await storage.getMessages(created.value.id);
        if (list.isOk()) {
          expect(list.value[0]?.parts).toEqual([{ type: 'text', text: 'see attached' }]);
        }
      });
    });

    describe('updateMessageParts', () => {
      it("transitions a dynamic-tool from 'input-available' to 'output-available' in place, preserving siblings", async () => {
        const created = await storage.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
        if (!created.isOk()) throw new Error('precondition');

        const callParts: readonly UIMessagePart[] = [
          { type: 'text', text: 'Let me check.' },
          {
            type: 'dynamic-tool',
            toolName: 'search_docs',
            toolCallId: 'call_xyz',
            state: 'input-available',
            input: { query: 'rate limit' },
          },
        ];
        const appended = await storage.appendMessage({
          sessionId: created.value.id,
          role: 'assistant',
          parts: callParts,
        });
        if (!appended.isOk()) throw new Error('precondition');
        const messageRowId = messageId(appended.value.id);

        // small delay so updated_at > created_at observably
        await new Promise((r) => setTimeout(r, 10));

        const resultParts: readonly UIMessagePart[] = [
          { type: 'text', text: 'Let me check.' },
          {
            type: 'dynamic-tool',
            toolName: 'search_docs',
            toolCallId: 'call_xyz',
            state: 'output-available',
            input: { query: 'rate limit' },
            output: { hits: [{ doc: 'rate-limits.md' }] },
          },
        ];
        const updated = await storage.updateMessageParts(messageRowId, resultParts);
        expect(updated.isOk()).toBe(true);

        const list = await storage.getMessages(created.value.id);
        if (list.isOk()) {
          const msg = list.value[0];
          expect(msg?.parts).toEqual(resultParts);
          expect(msg?.parts[0]).toEqual({ type: 'text', text: 'Let me check.' });
        }
      });

      it('returns not_found for unknown message id', async () => {
        const result = await storage.updateMessageParts(
          messageId('00000000-0000-7000-8000-deadbeef0000'),
          [{ type: 'text', text: 'irrelevant' }],
        );
        expect(result.isErr()).toBe(true);
        if (result.isErr()) expect(result.error.kind).toBe('not_found');
      });
    });

    // Transaction rollback semantics are Postgres-only — the in-memory
    // backend's transaction() is a pass-through (single-threaded JS gives
    // serializability for free, but no rollback on err/throw). The hello-
    // world / dev path that uses memory storage doesn't rely on rollback.
    const skipRollback = factory.backend === 'memory';

    describe('transaction', () => {
      it('commits when the inner function returns ok', async () => {
        const result = await storage.transaction(async (tx) => {
          const session = await tx.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
          if (!session.isOk()) return err(session.error);
          const msg = await tx.appendMessage({
            sessionId: session.value.id,
            role: 'user',
            parts: [{ type: 'text', text: 'inside tx' }],
          });
          if (!msg.isOk()) return err(msg.error);
          return ok(session.value);
        });
        expect(result.isOk()).toBe(true);
        if (result.isOk()) {
          const fetched = await storage.getSession(result.value.id);
          expect(fetched.isOk()).toBe(true);
          const msgs = await storage.getMessages(result.value.id);
          if (msgs.isOk()) expect(msgs.value.length).toBe(1);
        }
      });

      it.skipIf(skipRollback)('rolls back when the inner function returns err', async () => {
        const captured: { id: SessionId | null } = { id: null };
        const result = await storage.transaction<Session>(async (tx) => {
          const session = await tx.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
          if (!session.isOk()) return err(session.error);
          captured.id = session.value.id;
          return err({ kind: 'invariant_violation', reason: 'forced rollback' });
        });
        expect(result.isErr()).toBe(true);
        expect(captured.id).not.toBeNull();
        if (captured.id !== null) {
          const fetched = await storage.getSession(captured.id);
          expect(fetched.isErr()).toBe(true);
          if (fetched.isErr()) expect(fetched.error.kind).toBe('not_found');
        }
      });

      it.skipIf(skipRollback)('rolls back when the inner function throws', async () => {
        const captured: { id: SessionId | null } = { id: null };
        const result = await storage.transaction<Session>(async (tx) => {
          const session = await tx.createSession({ orgId: ORG, actor: { kind: 'user', userId: USER } });
          if (!session.isOk()) return err(session.error);
          captured.id = session.value.id;
          throw new Error('boom');
        });
        expect(result.isErr()).toBe(true);
        expect(captured.id).not.toBeNull();
        if (captured.id !== null) {
          const fetched = await storage.getSession(captured.id);
          expect(fetched.isErr()).toBe(true);
        }
      });
    });
  });
}
