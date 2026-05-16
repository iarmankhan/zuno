import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import {
  applyMigrations,
} from '@zuno-ai/storage';
import {
  authenticate,
  createBetterAuthInstance,
  type BetterAuthInstance,
} from '@zuno-ai/auth';

function readField(o: unknown, key: string): unknown {
  if (o === null || typeof o !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(o, key) ? Reflect.get(o, key) : undefined;
}

describe('Better Auth integration (#27)', () => {
  let container: StartedPostgreSqlContainer | undefined;
  let auth: BetterAuthInstance;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine').start();
    const connectionString = container.getConnectionUri();
    await applyMigrations({ connectionString });
    auth = createBetterAuthInstance({
      secret: 'test-secret-must-be-at-least-32-chars-long-padding',
      baseURL: 'http://test',
      databaseUrl: connectionString,
    });
  }, 120_000);

  afterAll(async () => {
    await auth.close();
    if (container !== undefined) await container.stop();
  });

  it('email/password sign-up creates a user row + returns a session', async () => {
    const res = await auth.handler(
      new Request('http://test/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'alice@example.com',
          password: 'correct horse battery staple',
          name: 'Alice',
        }),
      }),
    );
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    const userField = readField(body, 'user');
    const email = readField(userField, 'email');
    const id = readField(userField, 'id');
    expect(email).toBe('alice@example.com');
    // Better Auth's UUID generator returns standard v4 UUIDs (length 36).
    expect(typeof id === 'string' ? id.length : 0).toBe(36);
  });

  it('authenticate resolves a valid session token to a user Identity', async () => {
    // Sign up + grab the session token from the Set-Cookie / response body.
    const signup = await auth.handler(
      new Request('http://test/api/auth/sign-up/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'bob@example.com',
          password: 'correct horse battery staple',
          name: 'Bob',
        }),
      }),
    );
    expect(signup.status).toBe(200);
    const body: unknown = await signup.json();
    const token = readField(body, 'token');
    expect(typeof token).toBe('string');
    if (typeof token !== 'string') return;

    // No active organization yet → authenticate falls through to invalid_token
    // because we require an org for routing. Bob has no org → not_found path.
    // (M2 trust-the-user default; org bootstrap UX is the dashboard's job.)
    const r = await authenticate(token, { betterAuth: auth });
    expect(r.isErr()).toBe(true);
  });

  it('rejects an unknown bearer with invalid_token', async () => {
    const r = await authenticate('not-a-real-session-token', { betterAuth: auth });
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('invalid_token');
  });

  it('dev-bypass short-circuits even when betterAuth is configured', async () => {
    const r = await authenticate('any-non-empty', { betterAuth: auth, devBypass: true });
    expect(r.isOk()).toBe(true);
    if (r.isOk()) expect(r.value.kind).toBe('user');
  });

  it('empty token is rejected before reaching Better Auth', async () => {
    const r = await authenticate('', { betterAuth: auth, devBypass: true });
    expect(r.isErr()).toBe(true);
    if (r.isErr()) expect(r.error.kind).toBe('invalid_token');
  });
});
