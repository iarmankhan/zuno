import { z } from 'zod';

export const SkillFrontmatterSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().min(1).max(1024),
  version: z.string().optional(),
  category: z.string().optional(),
  'disable-model-invocation': z.boolean().optional(),
  'required-tools': z.array(z.string()).optional(),
});

export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

export interface SkillSummary {
  readonly name: string;
  readonly description: string;
  readonly category: string | null;
  readonly disabledForModelInvocation: boolean;
  readonly source: 'org' | 'user' | 'repo';
}

export interface LoadedSkill {
  readonly frontmatter: SkillFrontmatter;
  readonly body: string;
  readonly skillDir: string;
  readonly supportingFiles: readonly string[];
  readonly source: 'org' | 'user' | 'repo';
}
