/**
 * Tiny SSE parser. Yields `{ event, data, id }` records as the body stream
 * delivers them. Handles multi-line `data:` fields per the SSE spec; ignores
 * comment lines and unknown directives.
 */
export interface SSEMessage {
  readonly event: string;
  readonly data: string;
  readonly id: string | null;
}

export async function* parseSSE(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<SSEMessage> {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let event = '';
  let data = '';
  let id: string | null = null;

  const flush = (): SSEMessage | null => {
    if (event === '' && data === '') return null;
    const msg: SSEMessage = { event, data, id };
    event = '';
    data = '';
    id = null;
    return msg;
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let lineEnd: number;
    while ((lineEnd = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, lineEnd).replace(/\r$/, '');
      buffer = buffer.slice(lineEnd + 1);

      if (line === '') {
        const msg = flush();
        if (msg !== null) yield msg;
        continue;
      }
      if (line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const raw = colon === -1 ? '' : line.slice(colon + 1);
      const valuePart = raw.startsWith(' ') ? raw.slice(1) : raw;

      if (field === 'event') event = valuePart;
      else if (field === 'data') data = data === '' ? valuePart : data + '\n' + valuePart;
      else if (field === 'id') id = valuePart;
    }
  }
  const tail = flush();
  if (tail !== null) yield tail;
}
