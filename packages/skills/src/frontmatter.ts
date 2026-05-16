import matter from 'gray-matter';
import { err, ok, type Result } from 'neverthrow';
import { SkillFrontmatterSchema, type SkillFrontmatter } from '@zuno-ai/shared';

export interface ParsedSkill {
  readonly frontmatter: SkillFrontmatter;
  readonly body: string;
}

export function parseFrontmatter(raw: string): Result<ParsedSkill, { readonly reason: string }> {
  const parsed = matter(raw);
  const result = SkillFrontmatterSchema.safeParse(parsed.data);
  if (!result.success) {
    return err({ reason: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  }
  return ok({ frontmatter: result.data, body: parsed.content });
}
