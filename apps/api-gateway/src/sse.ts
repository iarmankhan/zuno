import type { EventRow, Storage } from '@zuno/storage/interface';
import type { EventSequence, SessionId } from '@zuno/shared';

export async function* streamSse(
  storage: Storage,
  sessionId: SessionId,
  after: EventSequence | undefined,
): AsyncGenerator<string> {
  const replay = await storage.getEvents(sessionId, after);
  if (replay.isOk()) {
    for (const row of replay.value) {
      yield format(row);
    }
  }
  for await (const row of storage.subscribeEvents(sessionId, after)) {
    yield format(row);
  }
}

function format(row: EventRow): string {
  return `id: ${String(row.sequence)}\nevent: ${row.event.kind}\ndata: ${JSON.stringify(row.event.payload)}\n\n`;
}
