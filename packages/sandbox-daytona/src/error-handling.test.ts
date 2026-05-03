import { describe, expect, it } from 'vitest';
import { isAlreadyStoppedError } from './index.js';

describe('isAlreadyStoppedError', () => {
  it('matches the literal Daytona message', () => {
    const e = new Error('Sandbox is not started');
    expect(isAlreadyStoppedError(e)).toBe(true);
  });

  it('matches with surrounding context (DaytonaValidationError prefix)', () => {
    const e = new Error('DaytonaValidationError: Sandbox is not started');
    expect(isAlreadyStoppedError(e)).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isAlreadyStoppedError(new Error('SANDBOX IS NOT STARTED'))).toBe(true);
    expect(isAlreadyStoppedError(new Error('sandbox is not started'))).toBe(true);
  });

  it('matches "already stopped" wording variants', () => {
    expect(isAlreadyStoppedError(new Error('Sandbox is already stopped'))).toBe(true);
  });

  it('does not match unrelated errors', () => {
    expect(isAlreadyStoppedError(new Error('network timeout'))).toBe(false);
    expect(isAlreadyStoppedError(new Error('Sandbox not found'))).toBe(false);
    expect(isAlreadyStoppedError(new Error('quota exceeded'))).toBe(false);
  });

  it('handles non-Error values without crashing', () => {
    expect(isAlreadyStoppedError('Sandbox is not started')).toBe(true);
    expect(isAlreadyStoppedError(undefined)).toBe(false);
    expect(isAlreadyStoppedError(null)).toBe(false);
    expect(isAlreadyStoppedError({ message: 'Sandbox is not started' })).toBe(true);
  });

  it('handles AggregateError-like wrappers (matches inner message)', () => {
    const inner = new Error('Sandbox is not started');
    const outer = Object.assign(new Error('failed'), { errors: [inner] });
    expect(isAlreadyStoppedError(outer)).toBe(true);
  });
});
