#!/usr/bin/env tsx
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { execSync } from 'node:child_process';

interface Budget {
  readonly path: string;
  readonly maxLines: number;
  readonly recursive: boolean;
}

// Package budget: M1 set this at 2000 (TECH_SPEC §"Implementation Decisions").
// Raised to 3000 in M2 after #21–#27 + #31 + #38–#40 landed and the package
// hit 1867 LOC with #37 (compaction full) and #28 (RepoAccess + GitHub App)
// still ahead. RE-REVIEW AT 2500: if we cross that, the next ticket should
// preempt with a refactor that splits a hot module into a sibling, not a
// budget bump. The budget is a forcing function; raising it twice without a
// refactor is a smell.
const BUDGETS: readonly Budget[] = [
  { path: 'packages/agent-loop/src/loop.ts', maxLines: 500, recursive: false },
  { path: 'packages/agent-loop/src', maxLines: 3000, recursive: true },
];

function countLines(filePath: string): number {
  const content = readFileSync(filePath, 'utf8');
  return content.split('\n').length;
}

function listFiles(dir: string): readonly string[] {
  const out = execSync(
    `find "${dir}" -type f -name "*.ts" -not -name "*.test.ts" -not -path "*/node_modules/*" -not -path "*/dist/*"`,
    { encoding: 'utf8' },
  );
  return out.trim().split('\n').filter(Boolean);
}

function check(budget: Budget): { ok: boolean; actual: number } {
  const abs = resolve(budget.path);
  let stat;
  try {
    stat = statSync(abs);
  } catch {
    return { ok: true, actual: 0 };
  }

  if (!stat.isDirectory() && !budget.recursive) {
    const lines = countLines(abs);
    return { ok: lines <= budget.maxLines, actual: lines };
  }

  if (stat.isDirectory() && budget.recursive) {
    const files = listFiles(abs);
    const total = files.reduce((sum, f) => sum + countLines(f), 0);
    return { ok: total <= budget.maxLines, actual: total };
  }

  return { ok: true, actual: 0 };
}

let failed = false;
for (const budget of BUDGETS) {
  const { ok, actual } = check(budget);
  const status = ok ? 'OK' : 'OVER';
  console.warn(`[${status}] ${budget.path}: ${String(actual)} / ${String(budget.maxLines)} LOC`);
  if (!ok) failed = true;
}

if (failed) {
  console.error('LOC budget exceeded.');
  process.exit(1);
}
