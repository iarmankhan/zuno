// Thin client for the api-gateway's session endpoints. The chat-bot is a
// service-account caller (api-key path); user identity comes from the
// Slack user → Better Auth member mapping, which Better Auth's
// organization plugin handles. For M2 PoC the bot calls the gateway with
// its own service-account token; the per-user mapping lands when the
// Slack workspace ↔ org wiring is finalized.

export interface GatewayClientConfig {
  readonly baseUrl: string;
  readonly serviceAccountToken: string;
  /** Override fetch (mostly for tests). */
  readonly fetch?: typeof fetch;
}

export interface CreateRunResult {
  readonly sessionId: string;
  readonly runUrl: string;
  readonly eventsUrl: string;
}

export class GatewayClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(cfg: GatewayClientConfig) {
    this.baseUrl = cfg.baseUrl.replace(/\/$/, '');
    this.token = cfg.serviceAccountToken;
    this.fetchImpl = cfg.fetch ?? globalThis.fetch.bind(globalThis);
  }

  async createRun(args: { readonly prompt: string }): Promise<CreateRunResult> {
    const res = await this.fetchImpl(`${this.baseUrl}/agent/runs`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ prompt: args.prompt }),
    });
    if (!res.ok) {
      throw new Error(`gateway createRun ${String(res.status)}: ${await res.text()}`);
    }
    const body: unknown = await res.json();
    if (typeof body !== 'object' || body === null) {
      throw new Error(`gateway createRun returned non-object body`);
    }
    const sessionId = pickString(body, 'sessionId');
    const runUrl = pickString(body, 'runUrl');
    const eventsUrl = pickString(body, 'eventsUrl');
    if (sessionId === null || runUrl === null || eventsUrl === null) {
      throw new Error(`gateway createRun missing fields`);
    }
    return { sessionId, runUrl, eventsUrl };
  }

  /**
   * Append a follow-up user message to an existing run. Wraps
   * `POST /agent/runs/:id/messages`. Named `appendMessage` (not
   * `postMessage`) so the chat-bot's call-site reads as
   * "append to a run", matching the storage method.
   */
  async appendMessage(args: { readonly sessionId: string; readonly content: string }): Promise<void> {
    const res = await this.fetchImpl(`${this.baseUrl}/agent/runs/${args.sessionId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ content: args.content }),
    });
    if (!res.ok) {
      throw new Error(`gateway appendMessage ${String(res.status)}: ${await res.text()}`);
    }
  }
}

function pickString(o: object, key: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(o, key)) return null;
  const v: unknown = Reflect.get(o, key);
  return typeof v === 'string' ? v : null;
}
