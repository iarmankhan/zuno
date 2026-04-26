import { parseSSE } from './sse.js';

export interface ZunoClientConfig {
  readonly baseUrl: string;
  readonly authToken: string;
}

export interface CreateRunInput {
  readonly prompt: string;
  readonly repoUrl: string;
  readonly defaultBranch?: string;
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
        repoUrl: input.repoUrl,
        ...(input.defaultBranch !== undefined ? { defaultBranch: input.defaultBranch } : {}),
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

  async *streamEvents(
    sessionId: string,
    after: number | null,
  ): AsyncGenerator<{ readonly event: string; readonly data: unknown; readonly id: string | null }> {
    const url = new URL(`${this.cfg.baseUrl}/agent/runs/${sessionId}/events`);
    if (after !== null) url.searchParams.set('after', String(after));
    const r = await fetch(url, { headers: this.headers({ accept: 'text/event-stream' }) });
    if (!r.ok || r.body === null) {
      throw new Error(`streamEvents: ${String(r.status)} ${await r.text()}`);
    }
    const reader = r.body.getReader();
    try {
      for await (const msg of parseSSE(reader)) {
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(msg.data);
        } catch {
          parsed = msg.data;
        }
        yield { event: msg.event, data: parsed, id: msg.id };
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
