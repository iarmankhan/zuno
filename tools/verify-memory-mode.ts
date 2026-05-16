/**
 * Local verification of the 0.2.0 zero-config path. Wires a
 * `MockLanguageModelV3` so we exercise the full createZuno → chat() →
 * storage → event flow without burning a real LLM call. Deletable —
 * not part of the published surface or CI.
 *
 * Run: pnpm tsx tools/verify-memory-mode.ts
 */

import { createZuno } from '@zuno-ai/sdk';
import { MockLanguageModelV3 } from 'ai/test';
import type { LanguageModelV3StreamPart, LanguageModelV3Usage } from '@ai-sdk/provider';

function v3Usage(promptTokens = 10, completionTokens = 5): LanguageModelV3Usage {
  return {
    inputTokens: { total: promptTokens, noCache: promptTokens, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: completionTokens, text: completionTokens, reasoning: undefined },
  };
}

function streamOf(text: string): ReadableStream<LanguageModelV3StreamPart> {
  const parts: LanguageModelV3StreamPart[] = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 'text-1' },
    { type: 'text-delta', id: 'text-1', delta: text },
    { type: 'text-end', id: 'text-1' },
    {
      type: 'finish',
      finishReason: { unified: 'stop', raw: 'stop' },
      usage: v3Usage(),
    },
  ];
  return new ReadableStream<LanguageModelV3StreamPart>({
    start(controller) {
      for (const p of parts) controller.enqueue(p);
      controller.close();
    },
  });
}

async function main(): Promise<void> {
  // The mock returns whatever we tell it; the test is whether Zuno wires
  // createZuno → chat() → assistant text correctly.
  let callIndex = 0;
  const replies = ['Hello, world.', 'I remember you mentioned teal.'];
  const model = new MockLanguageModelV3({
    doStream: async () =>
      Promise.resolve({
        stream: streamOf(replies[callIndex++] ?? 'fallback'),
        request: { body: '' },
        response: { headers: {} },
      }),
  });

  console.log('▸ createZuno({ model }) — no database config');
  const zuno = await createZuno({ model });
  console.log('  ok — defaults orgId=' + zuno.defaults.orgId.slice(0, 8) + '…');

  console.log('▸ zuno.chat("hi")');
  const reply1 = await zuno.chat('hi');
  if (reply1 !== 'Hello, world.') {
    console.error(`  FAIL — expected "Hello, world.", got "${reply1}"`);
    process.exit(1);
  }
  console.log(`  ok — reply: "${reply1}"`);

  console.log('▸ zuno.chat() again — session continuity');
  const reply2 = await zuno.chat('my favourite colour is teal. what is it?');
  if (reply2 !== 'I remember you mentioned teal.') {
    console.error(`  FAIL — expected "I remember you mentioned teal.", got "${reply2}"`);
    process.exit(1);
  }
  console.log(`  ok — reply: "${reply2}"`);

  console.log('▸ verify both messages are in the same session');
  const sessions = await zuno.storage.getMessages(
    // Hack to read the cached default session: createSession was called
    // exactly once by getOrCreateDefaultSession; grab its ID by listing.
    (
      await zuno.storage.listSessionsForUser(zuno.defaults.userId, { limit: 10 })
    ).match(
      (arr) => arr[0]!.id,
      (e) => {
        throw new Error(`listSessions failed: ${JSON.stringify(e)}`);
      },
    ),
  );
  const msgs = sessions.match(
    (arr) => arr,
    (e) => {
      throw new Error(`getMessages failed: ${JSON.stringify(e)}`);
    },
  );
  const userMessages = msgs.filter((m) => m.role === 'user').length;
  const assistantMessages = msgs.filter((m) => m.role === 'assistant').length;
  if (userMessages !== 2 || assistantMessages !== 2) {
    console.error(
      `  FAIL — expected 2 user + 2 assistant messages, got ${userMessages} + ${assistantMessages}`,
    );
    process.exit(1);
  }
  console.log(`  ok — ${userMessages} user, ${assistantMessages} assistant messages in one session`);

  console.log('▸ zuno.reset() — fresh session for next chat');
  zuno.reset();
  const _reply3 = await zuno.chat('what colour did i say?');
  const sessions2 = (await zuno.storage.listSessionsForUser(zuno.defaults.userId, { limit: 10 })).match(
    (a) => a,
    () => [],
  );
  if (sessions2.length !== 2) {
    console.error(`  FAIL — expected 2 sessions after reset, got ${sessions2.length}`);
    process.exit(1);
  }
  console.log(`  ok — ${sessions2.length} distinct sessions after reset`);

  console.log('▸ zuno.shutdown()');
  await zuno.shutdown();
  console.log('  ok');

  console.log('\nALL CHECKS PASSED — 0.2.0 zero-config path works end-to-end.');
}

void main().catch((e: unknown) => {
  console.error('UNCAUGHT:', e);
  process.exit(1);
});
