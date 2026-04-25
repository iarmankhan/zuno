/**
 * Render an SSE-decoded AgentEvent as a human-readable line for the CLI.
 * Returns null when the event should be silently consumed (e.g. cost updates
 * during streaming, which we summarize at the end instead).
 */
export interface FormattedEvent {
  readonly line: string;
  readonly terminal: 'completed' | 'failed' | null;
}

interface SSEEvent {
  readonly kind: string;
  readonly payload: unknown;
}

export function formatEvent(evt: SSEEvent): FormattedEvent | null {
  switch (evt.kind) {
    case 'agent.run.created':
      return { line: dim('▸ run created'), terminal: null };
    case 'agent.turn.started': {
      const turnIndex = readNumber(evt.payload, 'turnIndex');
      return { line: dim(`▸ turn ${String(turnIndex)} started`), terminal: null };
    }
    case 'agent.message.completed': {
      const summary = readString(evt.payload, 'contentSummary');
      return { line: `${prefix('msg')} ${summary}`, terminal: null };
    }
    case 'agent.tool.called': {
      const tool = readString(evt.payload, 'tool');
      const args = readString(evt.payload, 'argsSummary');
      return { line: `${prefix('tool')} ${tool} ${dim(args)}`, terminal: null };
    }
    case 'agent.tool.completed': {
      const status = readString(evt.payload, 'status');
      const summary = readString(evt.payload, 'summary');
      const tag = status === 'ok' ? prefix('ok') : prefix('err');
      return { line: `${tag} ${summary}`, terminal: null };
    }
    case 'agent.run.cost_update': {
      const tokensIn = readNumber(evt.payload, 'tokensIn');
      const tokensOut = readNumber(evt.payload, 'tokensOut');
      return { line: dim(`▸ ${String(tokensIn)} in / ${String(tokensOut)} out tokens`), terminal: null };
    }
    case 'agent.run.warning': {
      const reason = readString(evt.payload, 'reason');
      return { line: `${prefix('warn')} ${reason}`, terminal: null };
    }
    case 'agent.run.completed':
      return { line: `${prefix('done')} session completed`, terminal: 'completed' };
    case 'agent.run.failed': {
      const reason = readString(evt.payload, 'reason');
      return { line: `${prefix('fail')} ${reason}`, terminal: 'failed' };
    }
    default:
      return null;
  }
}

function prefix(label: string): string {
  return `[${label}]`;
}

function dim(s: string): string {
  return s;
}

function readField(p: unknown, key: string): unknown {
  if (p === null || typeof p !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(p, key)
    ? Reflect.get(p, key)
    : undefined;
}

function readString(p: unknown, key: string): string {
  const v = readField(p, key);
  return typeof v === 'string' ? v : '';
}

function readNumber(p: unknown, key: string): number {
  const v = readField(p, key);
  return typeof v === 'number' ? v : 0;
}
