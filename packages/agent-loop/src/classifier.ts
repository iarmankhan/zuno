export type ModelError =
  | { readonly kind: 'rate_limit'; readonly retryAfterMs?: number }
  | { readonly kind: 'auth' }
  | { readonly kind: 'overloaded' }
  | { readonly kind: 'context_overflow' }
  | { readonly kind: 'budget_exceeded' }
  | { readonly kind: 'unknown'; readonly raw: string };

export function classifyModelError(e: unknown): ModelError {
  if (e instanceof Error) {
    const msg = e.message.toLowerCase();
    if (msg.includes('rate limit') || msg.includes('429')) return { kind: 'rate_limit' };
    if (msg.includes('unauthorized') || msg.includes('401')) return { kind: 'auth' };
    if (msg.includes('overloaded') || msg.includes('529')) return { kind: 'overloaded' };
    if (msg.includes('context length') || msg.includes('too long')) return { kind: 'context_overflow' };
    return { kind: 'unknown', raw: e.message };
  }
  return { kind: 'unknown', raw: String(e) };
}
