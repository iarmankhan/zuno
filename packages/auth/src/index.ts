import { err, ok, type Result } from 'neverthrow';
import { orgId, serviceAccountId, userId, type Actor, type OrgId, type RepoId, type ServiceAccountId, type UserId } from '@zuno/shared';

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

// M1 dev-mode auth. ZUNO_DEV_AUTH_BYPASS=true returns a hardcoded developer
// identity for any non-empty token. Real Better Auth (organization, sso,
// api-key plugins) lands in M2 — this module's exported shape is unchanged
// across that swap.
export interface AuthConfig {
  readonly betterAuthSecret?: string;
  readonly betterAuthUrl?: string;
  readonly databaseUrl?: string;
  readonly githubAppId?: string;
  readonly githubAppPrivateKey?: string;
  readonly githubWebhookSecret?: string;
  /** When true, every non-empty bearer maps to the dev identity. M1 only. */
  readonly devBypass?: boolean;
  /** Fixed key the cron / webhook endpoints accept under X-Zuno-Internal-Token. */
  readonly internalToken?: string;
}

export const DEV_USER_ID = userId('00000000-0000-7000-8000-000000000001');
export const DEV_ORG_ID = orgId('00000000-0000-7000-8000-000000000002');
export const DEV_SERVICE_ACCOUNT_ID = serviceAccountId('00000000-0000-7000-8000-000000000003');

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

export function authenticate(token: string, config: AuthConfig): Promise<Result<Identity, AuthError>> {
  if (config.devBypass !== true) {
    return Promise.resolve(
      err<Identity, AuthError>({
        kind: 'unavailable',
        reason: 'Real auth provider not configured — ZUNO_DEV_AUTH_BYPASS=true is the M1 path',
      }),
    );
  }
  if (token.trim().length === 0) {
    return Promise.resolve(err<Identity, AuthError>({ kind: 'invalid_token', reason: 'empty token' }));
  }
  return Promise.resolve(ok<Identity, AuthError>(DEV_USER_IDENTITY));
}

export function authorize(_input: AuthorizeInput, _config: AuthConfig): Promise<Result<AuthorizeDecision, AuthError>> {
  // Trust-the-user mode for M1. Real RBAC (org_admin, member, read_only) lands
  // with #20-equivalent governance work in M3.
  return Promise.resolve(ok<AuthorizeDecision, AuthError>({ allow: true, reason: 'M1 dev mode: all actions allowed' }));
}

export function canAccessRepo(
  _actor: Actor,
  _repoId: RepoId,
  _permission: RepoPermission,
  _config: AuthConfig,
): Promise<Result<boolean, AuthError>> {
  // GitHub App permission delegation lands with M2. M1 trusts the dev user.
  return Promise.resolve(ok<boolean, AuthError>(true));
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
    return err<Identity, AuthError>({
      kind: 'unavailable',
      reason: 'internalToken not configured',
    });
  }
  if (presented === null || presented === undefined || presented.length === 0) {
    return err<Identity, AuthError>({ kind: 'invalid_token', reason: 'missing token' });
  }
  if (!constantTimeEqual(presented, expected)) {
    return err<Identity, AuthError>({ kind: 'invalid_token', reason: 'token mismatch' });
  }
  return ok<Identity, AuthError>(DEV_SERVICE_ACCOUNT_IDENTITY);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
