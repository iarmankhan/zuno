export interface ProgrammerError extends Error {
  readonly kind: 'programmer_error';
}

export function isProgrammerError(e: unknown): e is ProgrammerError {
  return e instanceof Error && 'kind' in e && (e as { kind: unknown }).kind === 'programmer_error';
}
