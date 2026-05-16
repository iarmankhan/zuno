import { readFile, readdir, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { err, ok, type Result } from 'neverthrow';
import type { LoadedSkill, SkillSummary } from '@zuno-ai/shared';
import { parseFrontmatter } from '../frontmatter.js';
import { scanForThreats } from '../threat-patterns.js';
import type { SkillError, SkillRepository, SkillScope } from '../interface/index.js';

export interface FsSkillRepositoryConfig {
  readonly orgSkillsRoot: string;
  readonly userSkillsRoot: string;
  readonly repoSkillsRoot: string;
}

type SkillSource = 'org' | 'user' | 'repo';

interface DiscoveredSkill {
  readonly name: string;
  readonly skillDir: string;
  readonly source: SkillSource;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function listSkillDirs(root: string, source: SkillSource): Promise<readonly DiscoveredSkill[]> {
  if (!(await pathExists(root))) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const dirs: DiscoveredSkill[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillDir = join(root, entry.name);
    if (await pathExists(join(skillDir, 'SKILL.md'))) {
      dirs.push({ name: entry.name, skillDir, source });
    }
  }
  return dirs;
}

function rootsForScope(
  scope: SkillScope,
  config: FsSkillRepositoryConfig,
): readonly { readonly root: string; readonly source: SkillSource }[] {
  const roots: { readonly root: string; readonly source: SkillSource }[] = [
    { root: config.orgSkillsRoot, source: 'org' },
    { root: join(config.userSkillsRoot, scope.userId), source: 'user' },
  ];
  if (scope.repoId !== null) {
    roots.push({ root: config.repoSkillsRoot, source: 'repo' });
  }
  return roots;
}

async function discoverAll(
  scope: SkillScope,
  config: FsSkillRepositoryConfig,
): Promise<readonly DiscoveredSkill[]> {
  const roots = rootsForScope(scope, config);
  const out: DiscoveredSkill[] = [];
  for (const { root, source } of roots) {
    const found = await listSkillDirs(root, source);
    for (const d of found) {
      if (!out.some((x) => x.name === d.name)) {
        out.push(d);
      }
    }
  }
  return out;
}

async function listSupportingFiles(skillDir: string): Promise<readonly string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const rel = relative(skillDir, full);
        if (rel === 'SKILL.md') continue;
        out.push(rel);
      }
    }
  }
  await walk(skillDir);
  return out.sort();
}

async function loadSkillFromDir(d: DiscoveredSkill): Promise<Result<LoadedSkill, SkillError>> {
  const raw = await readFile(join(d.skillDir, 'SKILL.md'), 'utf8');
  const parsed = parseFrontmatter(raw);
  if (parsed.isErr()) {
    return err({ kind: 'invalid_frontmatter', reason: parsed.error.reason });
  }
  if (parsed.value.frontmatter.name !== d.name) {
    return err({
      kind: 'invalid_frontmatter',
      reason: `frontmatter.name "${parsed.value.frontmatter.name}" does not match directory "${d.name}"`,
    });
  }
  const threat = scanForThreats(parsed.value.body);
  if (threat !== null) {
    return err({ kind: 'threat_blocked', pattern: threat.id });
  }
  const supportingFiles = await listSupportingFiles(d.skillDir);
  return ok({
    frontmatter: parsed.value.frontmatter,
    body: parsed.value.body,
    skillDir: d.skillDir,
    supportingFiles,
    source: d.source,
  });
}

function isSafeRelative(skillDir: string, relPath: string): boolean {
  if (relPath.length === 0) return false;
  if (isAbsolute(relPath)) return false;
  const resolved = resolve(skillDir, relPath);
  const rel = relative(skillDir, resolved);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  return true;
}

export function createFsSkillRepository(config: FsSkillRepositoryConfig): SkillRepository {
  return {
    async list(scope: SkillScope): Promise<Result<readonly SkillSummary[], SkillError>> {
      const discoveries = await discoverAll(scope, config);
      const summaries: SkillSummary[] = [];
      for (const d of discoveries) {
        const loaded = await loadSkillFromDir(d);
        if (loaded.isErr()) {
          console.warn(
            `[zuno/skills] Skipping malformed skill "${d.name}" at ${d.skillDir}: ${loaded.error.kind}`,
          );
          continue;
        }
        const fm = loaded.value.frontmatter;
        if (fm['disable-model-invocation'] === true) continue;
        summaries.push({
          name: fm.name,
          description: fm.description,
          category: fm.category ?? null,
          disabledForModelInvocation: false,
          alwaysLoaded: fm.always_loaded === true,
          source: loaded.value.source,
        });
      }
      return ok(summaries);
    },

    async load(scope: SkillScope, name: string): Promise<Result<LoadedSkill, SkillError>> {
      const discoveries = await discoverAll(scope, config);
      const target = discoveries.find((d) => d.name === name);
      if (target === undefined) return err({ kind: 'not_found', name });
      return loadSkillFromDir(target);
    },

    async loadSupporting(
      scope: SkillScope,
      name: string,
      relPath: string,
    ): Promise<Result<string, SkillError>> {
      const discoveries = await discoverAll(scope, config);
      const target = discoveries.find((d) => d.name === name);
      if (target === undefined) return err({ kind: 'not_found', name });
      if (!isSafeRelative(target.skillDir, relPath)) {
        return err({ kind: 'forbidden_traversal', reason: relPath });
      }
      try {
        const content = await readFile(resolve(target.skillDir, relPath), 'utf8');
        return ok(content);
      } catch {
        return err({ kind: 'not_found', name: relPath });
      }
    },
  };
}
