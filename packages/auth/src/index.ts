import type { Result } from 'neverthrow';
import type { Actor, OrgId, RepoId, ServiceAccountId, UserId } from '@zuno/shared';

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

export interface AuthConfig {
  readonly betterAuthSecret: string;
  readonly betterAuthUrl: string;
  readonly databaseUrl: string;
  readonly githubAppId?: string;
  readonly githubAppPrivateKey?: string;
  readonly githubWebhookSecret?: string;
}

export function authenticate(_token: string, _config: AuthConfig): Promise<Result<Identity, AuthError>> {
  throw new Error('authenticate: not yet implemented (M1)');
}

export function authorize(_input: AuthorizeInput, _config: AuthConfig): Promise<Result<AuthorizeDecision, AuthError>> {
  throw new Error('authorize: not yet implemented (M1)');
}

export function canAccessRepo(
  _actor: Actor,
  _repoId: RepoId,
  _permission: RepoPermission,
  _config: AuthConfig,
): Promise<Result<boolean, AuthError>> {
  throw new Error('canAccessRepo: not yet implemented (M1)');
}
