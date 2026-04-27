import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CryptoConfigError,
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
} from './secrets-crypto.js';

describe('parseEncryptionKey', () => {
  it('parses a 64-char hex string into a 32-byte Buffer', () => {
    const k = parseEncryptionKey('00'.repeat(32));
    expect(k.length).toBe(32);
  });

  it('accepts uppercase + whitespace', () => {
    const k = parseEncryptionKey(`  ${'AB'.repeat(32)}\n`);
    expect(k.length).toBe(32);
    expect(k[0]).toBe(0xab);
  });

  it('rejects non-hex characters', () => {
    expect(() => parseEncryptionKey('zz'.repeat(32))).toThrow(CryptoConfigError);
  });

  it('rejects wrong length', () => {
    expect(() => parseEncryptionKey('00'.repeat(16))).toThrow(/must be 64 hex chars/);
  });
});

describe('encrypt/decrypt roundtrip', () => {
  const key = randomBytes(32);

  it('roundtrips a short string', () => {
    const blob = encryptSecret('hunter2', key);
    expect(decryptSecret(blob, key)).toBe('hunter2');
  });

  it('roundtrips a longer string with newlines', () => {
    const value = 'line1\nline2\n\nline4 — with non-ASCII: ßøµ\n';
    expect(decryptSecret(encryptSecret(value, key), key)).toBe(value);
  });

  it('roundtrips an empty string', () => {
    expect(decryptSecret(encryptSecret('', key), key)).toBe('');
  });

  it('produces different ciphertexts for the same plaintext (random IV)', () => {
    const a = encryptSecret('value', key);
    const b = encryptSecret('value', key);
    expect(a.equals(b)).toBe(false);
  });

  it('output format is iv(12) || ciphertext || tag(16)', () => {
    const blob = encryptSecret('hello', key);
    // 12 + 5 + 16 = 33
    expect(blob.length).toBe(12 + 5 + 16);
  });

  it('decryption with wrong key throws', () => {
    const blob = encryptSecret('value', key);
    expect(() => decryptSecret(blob, randomBytes(32))).toThrow();
  });

  it('tampered ciphertext fails GCM auth', () => {
    const blob = encryptSecret('value', key);
    blob.writeUInt8(blob.readUInt8(15) ^ 0xff, 15);
    expect(() => decryptSecret(blob, key)).toThrow();
  });
});
