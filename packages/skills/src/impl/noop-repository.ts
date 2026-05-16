// No-op SkillRepository for embedded callers that don't ship a skill
// directory layout. The agent loop already handles an empty skill list
// cleanly (loadAlwaysLoadedSkillsBlock returns '', the load_skill tool
// surfaces not_found), so this is purely about removing the "where do
// my skill roots live?" decision from integrators that have no skills.

import { err, ok, type Result } from 'neverthrow';
import type { LoadedSkill, SkillSummary } from '@zuno-ai/shared';
import type { SkillError, SkillRepository, SkillScope } from '../interface/index.js';

export function createNoopSkillRepository(): SkillRepository {
  return {
    async list(_scope: SkillScope): Promise<Result<readonly SkillSummary[], SkillError>> {
      return ok([]);
    },
    async load(_scope: SkillScope, name: string): Promise<Result<LoadedSkill, SkillError>> {
      return err({ kind: 'not_found', name });
    },
    async loadSupporting(
      _scope: SkillScope,
      name: string,
      _relPath: string,
    ): Promise<Result<string, SkillError>> {
      return err({ kind: 'not_found', name });
    },
  };
}
