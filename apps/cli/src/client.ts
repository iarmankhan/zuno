import type { ZunoUIMessageChunk } from './event-formatter.js';
import { parseSSE } from './sse.js';

export interface ZunoClientConfig {
  readonly baseUrl: string;
  readonly authToken: string;
}

export interface CreateRunInput {
  readonly prompt: string;
  readonly iterationBudget?: number;
}

export interface CreateRunOutput {
  readonly sessionId: string;
  readonly runUrl: string;
  readonly eventsUrl: string;
}

export interface RunSummary {
  readonly id: string;
  readonly state: { readonly kind: string };
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly endReason: string | null;
}

export class ZunoClient {
  constructor(private readonly cfg: ZunoClientConfig) {}

  async createRun(input: CreateRunInput): Promise<CreateRunOutput> {
    const r = await fetch(`${this.cfg.baseUrl}/agent/runs`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        prompt: input.prompt,
        ...(input.iterationBudget !== undefined ? { iterationBudget: input.iterationBudget } : {}),
      }),
    });
    if (!r.ok) throw new Error(`createRun: ${String(r.status)} ${await r.text()}`);
    const body: unknown = await r.json();
    return readCreateRunOutput(body);
  }

  async listRuns(limit: number | null): Promise<readonly RunSummary[]> {
    const url = new URL(`${this.cfg.baseUrl}/agent/runs`);
    if (limit !== null) url.searchParams.set('limit', String(limit));
    const r = await fetch(url, { headers: this.headers({}) });
    if (!r.ok) throw new Error(`listRuns: ${String(r.status)} ${await r.text()}`);
    const body: unknown = await r.json();
    return readRuns(body);
  }

  /**
   * Stream `/agent/runs/:id/events` as AI SDK v6 UIMessage chunks. The
   * server emits one `data: <UIMessageChunk JSON>` SSE frame per chunk
   * and terminates with `data: [DONE]`; the SSE `event:` and `id:`
   * fields are unused by the v6 protocol and are ignored here.
   */
  async *streamEvents(
    sessionId: string,
    after: number | null,
  ): AsyncGenerator<ZunoUIMessageChunk> {
    const url = new URL(`${this.cfg.baseUrl}/agent/runs/${sessionId}/events`);
    if (after !== null) url.searchParams.set('after', String(after));
    const r = await fetch(url, { headers: this.headers({ accept: 'text/event-stream' }) });
    if (!r.ok || r.body === null) {
      throw new Error(`streamEvents: ${String(r.status)} ${await r.text()}`);
    }
    const reader = r.body.getReader();
    try {
      for await (const msg of parseSSE(reader)) {
        if (msg.data === '[DONE]') return;
        const chunk = parseChunk(msg.data);
        if (chunk !== null) yield chunk;
      }
    } finally {
      reader.releaseLock();
    }
  }

  private headers(extra: Record<string, string>): Record<string, string> {
    return {
      authorization: `Bearer ${this.cfg.authToken}`,
      ...extra,
    };
  }
}

function readCreateRunOutput(body: unknown): CreateRunOutput {
  const sessionId = readString(body, 'sessionId');
  const runUrl = readString(body, 'runUrl');
  const eventsUrl = readString(body, 'eventsUrl');
  if (sessionId === null || runUrl === null || eventsUrl === null) {
    throw new Error('createRun: missing fields in response');
  }
  return { sessionId, runUrl, eventsUrl };
}

function readRuns(body: unknown): readonly RunSummary[] {
  const runsRaw = readField(body, 'runs');
  if (!Array.isArray(runsRaw)) return [];
  const out: RunSummary[] = [];
  for (const item of runsRaw) {
    const id = readString(item, 'id');
    const state = readField(item, 'state');
    const stateKind = readString(state, 'kind');
    if (id === null || stateKind === null) continue;
    out.push({
      id,
      state: { kind: stateKind },
      startedAt: readString(item, 'startedAt') ?? '',
      endedAt: readString(item, 'endedAt'),
      endReason: readString(item, 'endReason'),
    });
  }
  return out;
}

function readField(o: unknown, key: string): unknown {
  if (o === null || typeof o !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(o, key)
    ? Reflect.get(o, key)
    : undefined;
}

function readString(o: unknown, key: string): string | null {
  const v = readField(o, key);
  return typeof v === 'string' ? v : null;
}

function isChunk(x: unknown): x is ZunoUIMessageChunk {
  // The gateway is the only producer of this stream and it's covered by
  // wire-shape + readUIMessageStream cross-validation tests; a structural
  // discriminator check is sufficient for a CLI consumer.
  if (x === null || typeof x !== 'object') return false;
  return typeof readField(x, 'type') === 'string';
}

function parseChunk(s: string): ZunoUIMessageChunk | null {
  try {
    const parsed: unknown = JSON.parse(s);
    return isChunk(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
