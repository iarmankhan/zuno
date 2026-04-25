import type { SkillRepository } from '../interface/index.js';

export interface FsSkillRepositoryConfig {
  readonly orgSkillsRoot: string;
  readonly userSkillsRoot: string;
  readonly repoSkillsRoot: string;
}

export function createFsSkillRepository(_config: FsSkillRepositoryConfig): SkillRepository {
  throw new Error('createFsSkillRepository: not yet implemented (M1)');
}
