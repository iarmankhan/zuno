export interface ProgrammerError extends Error {
  readonly kind: 'programmer_error';
}

export function isProgrammerError(e: unknown): e is ProgrammerError {
  if (!(e instanceof Error)) return false;
  if (!('kind' in e)) return false;
  return e.kind === 'programmer_error';
}
