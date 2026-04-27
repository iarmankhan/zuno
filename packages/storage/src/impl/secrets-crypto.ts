import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM secret encryption used by `org_secrets`.
 *
 * Wire format: `iv (12) || ciphertext (n) || tag (16)`. Stored as a single
 * `bytea` in Postgres. The 12-byte IV is per-message random, NOT a counter
 * — collisions across the lifetime of a key are negligible at our scale,
 * and reusing IVs with GCM breaks the security proof.
 *
 * Key: 32 bytes. Sourced from `ZUNO_SECRET_ENCRYPTION_KEY` env (64 hex
 * chars) at gateway boot. Required when org_secrets is in use; storage
 * methods that touch encrypted data return an `unavailable` error when
 * no key is configured.
 *
 * Key rotation is M3 — the multi-tenant story. For M2 single-tenant we
 * accept env-as-source-of-truth.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export class CryptoConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoConfigError';
  }
}

export function parseEncryptionKey(hex: string): Buffer {
  const cleaned = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(cleaned)) {
    throw new CryptoConfigError('ZUNO_SECRET_ENCRYPTION_KEY must be hex');
  }
  if (cleaned.length !== KEY_BYTES * 2) {
    throw new CryptoConfigError(
      `ZUNO_SECRET_ENCRYPTION_KEY must be ${String(KEY_BYTES * 2)} hex chars (= ${String(KEY_BYTES)} bytes); got ${String(cleaned.length)}`,
    );
  }
  return Buffer.from(cleaned, 'hex');
}

export function encryptSecret(plaintext: string, key: Buffer): Buffer {
  if (key.length !== KEY_BYTES) {
    throw new CryptoConfigError(`encryption key must be exactly ${String(KEY_BYTES)} bytes`);
  }
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ciphertext, tag]);
}

export function decryptSecret(blob: Buffer, key: Buffer): string {
  if (key.length !== KEY_BYTES) {
    throw new CryptoConfigError(`encryption key must be exactly ${String(KEY_BYTES)} bytes`);
  }
  if (blob.length < IV_BYTES + TAG_BYTES) {
    throw new CryptoConfigError(
      `ciphertext too short: ${String(blob.length)} bytes (minimum ${String(IV_BYTES + TAG_BYTES)})`,
    );
  }
  const iv = blob.subarray(0, IV_BYTES);
  const tag = blob.subarray(blob.length - TAG_BYTES);
  const ciphertext = blob.subarray(IV_BYTES, blob.length - TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}
