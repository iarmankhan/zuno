import { err, ok, type Result } from 'neverthrow';
import {
  orgId as brandOrgId,
  serviceAccountId as brandServiceAccountId,
  userId as brandUserId,
  type Actor,
  type OrgId,
  type RepoId,
  type ServiceAccountId,
  type UserId,
} from '@zuno/shared';
import type { BetterAuthInstance } from './better-auth-instance.js';

export {
  createBetterAuthInstance,
  type BetterAuthInstance,
  type BetterAuthInstanceConfig,
} from './better-auth-instance.js';

export type AuthError =
  | { readonly kind: 'invalid_token'; readonly reason: string }
  | { readonly kind: 'expired_token' }
  | { readonly kind: 'not_found'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

export type PlatformRole = 'org_admin' | 'member' | 'read_only';
export type RepoPermission = 'read' | 'write' | 'admin';

export type Identity =
  | { readonly kind: 'user'; readonly userId: UserId; readonly orgId: OrgId; readonly role: PlatformRole }
  | { readonly kind: 'service_account'; readonly serviceAccountId: ServiceAccountId; readonly orgId: OrgId };

export interface AuthorizeInput {
  readonly actor: Actor;
  readonly op: string;
  readonly resource: { readonly kind: string; readonly id: string };
}

export type AuthorizeDecision = { readonly allow: boolean; readonly reason: string };

/**
 * @zuno/auth runtime config.
 *
 * - `betterAuth`: configured Better Auth instance (production path). When
 *   set, `authenticate` resolves bearer tokens via BA's session lookup +
 *   apiKey plugin.
 * - `devBypass`: opt-in dev-only escape hatch. When `true`, every non-empty
 *   token resolves to `DEV_USER_IDENTITY`. Production deployments must NOT
 *   set this. Preserves the M1 e2e fixtures.
 * - `internalToken`: constant-time-compared key for the cron tick / webhook
 *   endpoints. Resolves to `DEV_SERVICE_ACCOUNT_IDENTITY` on match.
 */
export interface AuthConfig {
  readonly betterAuth?: BetterAuthInstance;
  readonly devBypass?: boolean;
  readonly internalToken?: string;
}

export const DEV_USER_ID = brandUserId('00000000-0000-7000-8000-000000000001');
export const DEV_ORG_ID = brandOrgId('00000000-0000-7000-8000-000000000002');
export const DEV_SERVICE_ACCOUNT_ID = brandServiceAccountId('00000000-0000-7000-8000-000000000003');

const DEV_USER_IDENTITY: Identity = {
  kind: 'user',
  userId: DEV_USER_ID,
  orgId: DEV_ORG_ID,
  role: 'org_admin',
};

const DEV_SERVICE_ACCOUNT_IDENTITY: Identity = {
  kind: 'service_account',
  serviceAccountId: DEV_SERVICE_ACCOUNT_ID,
  orgId: DEV_ORG_ID,
};

export async function authenticate(
  token: string,
  config: AuthConfig,
): Promise<Result<Identity, AuthError>> {
  if (token.trim().length === 0) {
    return err({ kind: 'invalid_token', reason: 'empty token' });
  }

  if (config.devBypass === true) {
    return ok(DEV_USER_IDENTITY);
  }

  const auth = config.betterAuth;
  if (auth === undefined) {
    return err({
      kind: 'unavailable',
      reason: 'Better Auth not configured (set betterAuth in AuthConfig or enable devBypass for dev)',
    });
  }

  // API key path. BA's apiKey plugin verifies the bearer against the hashed
  // `apikey.key` column; on success it returns `{ valid: true, key, error: null }`.
  const apiKeyHit = await verifyApiKeyToken(auth, token);
  if (apiKeyHit !== null) return ok(apiKeyHit);

  // Session path. BA reads the bearer from the `Authorization` header.
  const sessionHit = await verifySessionToken(auth, token);
  if (sessionHit !== null) return ok(sessionHit);

  return err({ kind: 'invalid_token', reason: 'token did not match any session or api key' });
}

/**
 * Service-account `Identity` derived from a verified API key. Reads the
 * orgId from the apiKey's `metadata` JSON column (set when an admin
 * provisions the key); the `serviceAccountId` is the apiKey row's `id`.
 */
async function verifyApiKeyToken(
  auth: BetterAuthInstance,
  token: string,
): Promise<Identity | null> {
  try {
    const result = await auth.api.verifyApiKey({ body: { key: token } });
    if (!isObject(result)) return null;
    const valid = readField(result, 'valid');
    if (valid !== true) return null;
    const keyRow = readField(result, 'key');
    if (!isObject(keyRow)) return null;
    const keyId = readField(keyRow, 'id');
    const metadata = readField(keyRow, 'metadata');
    const orgIdRaw = readMetaOrgId(metadata);
    if (typeof keyId !== 'string' || orgIdRaw === null) return null;
    return {
      kind: 'service_account',
      serviceAccountId: brandServiceAccountId(keyId),
      orgId: brandOrgId(orgIdRaw),
    };
  } catch {
    return null;
  }
}

async function verifySessionToken(
  auth: BetterAuthInstance,
  token: string,
): Promise<Identity | null> {
  try {
    const headers = new Headers();
    headers.set('authorization', `Bearer ${token}`);
    const session = await auth.api.getSession({ headers });
    if (!isObject(session)) return null;
    const user = readField(session, 'user');
    const sess = readField(session, 'session');
    if (!isObject(user) || !isObject(sess)) return null;
    const userIdRaw = readField(user, 'id');
    const activeOrg = readField(sess, 'activeOrganizationId');
    if (typeof userIdRaw !== 'string') return null;
    if (typeof activeOrg !== 'string') {
      // User has no active org — auth resolves but downstream needs an org;
      // surface as not_found so callers can prompt the user to pick one.
      return null;
    }
    return {
      kind: 'user',
      userId: brandUserId(userIdRaw),
      orgId: brandOrgId(activeOrg),
      // M2 trust-the-user mode. Real RBAC (org_admin / member / read_only)
      // is M3 governance work.
      role: 'org_admin',
    };
  } catch {
    return null;
  }
}

function readMetaOrgId(metadata: unknown): string | null {
  if (typeof metadata === 'string') {
    try {
      const parsed: unknown = JSON.parse(metadata);
      const v = readField(parsed, 'orgId');
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  }
  if (isObject(metadata)) {
    const v = readField(metadata, 'orgId');
    return typeof v === 'string' ? v : null;
  }
  return null;
}

function isObject(v: unknown): v is object {
  return v !== null && typeof v === 'object';
}

function readField(o: unknown, key: string): unknown {
  if (!isObject(o)) return undefined;
  return Object.prototype.hasOwnProperty.call(o, key) ? Reflect.get(o, key) : undefined;
}

export function authorize(
  _input: AuthorizeInput,
  _config: AuthConfig,
): Promise<Result<AuthorizeDecision, AuthError>> {
  // Trust-the-user mode for M2. Real RBAC (org_admin, member, read_only) lands
  // in M3 governance work.
  return Promise.resolve(ok({ allow: true, reason: 'M2 trust-the-user mode' }));
}

export function canAccessRepo(
  _actor: Actor,
  _repoId: RepoId,
  _permission: RepoPermission,
  _config: AuthConfig,
): Promise<Result<boolean, AuthError>> {
  // GitHub App permission delegation lands with M2 #28. Until then, trust the
  // authenticated user.
  return Promise.resolve(ok(true));
}

/**
 * Constant-time compare for the internal token used by the cron tick endpoint
 * and webhook receivers. Returns the dev service-account identity on match.
 */
export function verifyInternalToken(
  presented: string | null | undefined,
  config: AuthConfig,
): Result<Identity, AuthError> {
  const expected = config.internalToken;
  if (expected === undefined || expected.length === 0) {
    return err({ kind: 'unavailable', reason: 'internalToken not configured' });
  }
  if (presented === null || presented === undefined || presented.length === 0) {
    return err({ kind: 'invalid_token', reason: 'missing token' });
  }
  if (!constantTimeEqual(presented, expected)) {
    return err({ kind: 'invalid_token', reason: 'token mismatch' });
  }
  return ok(DEV_SERVICE_ACCOUNT_IDENTITY);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
