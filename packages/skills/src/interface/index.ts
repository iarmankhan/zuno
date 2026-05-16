import type { Result } from 'neverthrow';
import type { LoadedSkill, OrgId, RepoId, SkillSummary, UserId } from '@zuno-ai/shared';

export type SkillError =
  | { readonly kind: 'not_found'; readonly name: string }
  | { readonly kind: 'invalid_frontmatter'; readonly reason: string }
  | { readonly kind: 'threat_blocked'; readonly pattern: string }
  | { readonly kind: 'forbidden_traversal'; readonly reason: string };

export interface SkillScope {
  readonly orgId: OrgId;
  readonly userId: UserId;
  readonly repoId: RepoId | null;
}

export interface SkillRepository {
  list(scope: SkillScope): Promise<Result<readonly SkillSummary[], SkillError>>;
  load(scope: SkillScope, name: string): Promise<Result<LoadedSkill, SkillError>>;
  loadSupporting(scope: SkillScope, name: string, relPath: string): Promise<Result<string, SkillError>>;
}
