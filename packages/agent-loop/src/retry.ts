import { classifyModelError, type ModelError } from './classifier.js';

export interface RetryOptions {
  readonly maxAttempts: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

const DEFAULT_OPTIONS: RetryOptions = {
  maxAttempts: 4,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
};

function jitter(base: number): number {
  return base * (0.5 + Math.random());
}

function isRetryable(err: ModelError): boolean {
  return err.kind === 'rate_limit' || err.kind === 'overloaded';
}

export async function retryWithBackoff<T>(fn: () => Promise<T>, opts: Partial<RetryOptions> = {}): Promise<T> {
  const o: RetryOptions = { ...DEFAULT_OPTIONS, ...opts };
  let lastErr: unknown;
  for (let attempt = 0; attempt < o.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const classified = classifyModelError(e);
      if (!isRetryable(classified) || attempt === o.maxAttempts - 1) throw e;
      const delay = Math.min(jitter(o.baseDelayMs * 2 ** attempt), o.maxDelayMs);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
