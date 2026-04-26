import { z } from 'zod';

export const SkillFrontmatterSchema = z.object({
  name: z.string().min(1).max(64),
  description: z.string().min(1).max(1024),
  version: z.string().optional(),
  category: z.string().optional(),
  'disable-model-invocation': z.boolean().optional(),
  'required-tools': z.array(z.string()).optional(),
  /**
   * When `true`, the harness pre-loads this skill at session start and
   * concatenates its body into the system-prompt block (alongside Layer 2a
   * org memory). Used for skills like `org-rules` that every run should
   * follow by default.
   */
  always_loaded: z.boolean().optional(),
});

export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

export interface SkillSummary {
  readonly name: string;
  readonly description: string;
  readonly category: string | null;
  readonly disabledForModelInvocation: boolean;
  readonly alwaysLoaded: boolean;
  readonly source: 'org' | 'user' | 'repo';
}

export interface LoadedSkill {
  readonly frontmatter: SkillFrontmatter;
  readonly body: string;
  readonly skillDir: string;
  readonly supportingFiles: readonly string[];
  readonly source: 'org' | 'user' | 'repo';
}
