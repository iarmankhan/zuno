import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ScriptedTurn, TaskDef } from './types.js';

interface TaskMeta {
  readonly suite?: 'fixture' | 'real';
  readonly requiresNetwork?: boolean;
  readonly allowedSandboxKinds?: readonly string[];
  readonly iterationBudget?: number;
  readonly timeoutMs?: number;
}

export function loadTasks(tasksDir: string, judgesDir: string): readonly TaskDef[] {
  const out: TaskDef[] = [];
  for (const entry of readdirSync(tasksDir)) {
    const taskDir = join(tasksDir, entry);
    if (!statSync(taskDir).isDirectory()) continue;
    const def = loadTask(entry, taskDir, judgesDir);
    if (def !== null) out.push(def);
  }
  return out;
}

function loadTask(id: string, dir: string, judgesDir: string): TaskDef | null {
  const readmePath = join(dir, 'README.md');
  if (!existsSync(readmePath)) {
    console.warn(`task ${id}: missing README.md, skipping`);
    return null;
  }
  const readme = readFileSync(readmePath, 'utf8');
  const prompt = extractPromptFromReadme(readme);
  if (prompt === null) {
    console.warn(`task ${id}: README.md has no Prompt section, skipping`);
    return null;
  }
  const fixtures = collectFixtureFiles(join(dir, 'repo'));
  const setupScript = readSafe(join(dir, 'setup.sh'));
  const scoreScript = readSafe(join(dir, 'score.sh'));
  if (setupScript === null) {
    console.warn(`task ${id}: missing setup.sh, skipping`);
    return null;
  }
  if (scoreScript === null) {
    console.warn(`task ${id}: missing score.sh, skipping`);
    return null;
  }
  const extraTurns = parseTurnsJson(join(dir, 'turns.json'));
  const judgePrompt = readSafe(join(judgesDir, `${id}.md`));
  const meta = readMeta(join(dir, 'task.json'));
  return {
    id,
    dir,
    suite: meta.suite ?? 'fixture',
    requiresNetwork: meta.requiresNetwork ?? false,
    allowedSandboxKinds: meta.allowedSandboxKinds ?? null,
    iterationBudgetOverride: meta.iterationBudget ?? null,
    timeoutMsOverride: meta.timeoutMs ?? null,
    prompt,
    fixtureFiles: fixtures,
    setupScript,
    scoreScript,
    extraTurns,
    judgePrompt,
  };
}

function readMeta(path: string): TaskMeta {
  const raw = readSafe(path);
  if (raw === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new Error(`task metadata is not valid JSON (${path}): ${detail}`);
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`task metadata must be a JSON object (${path})`);
  }
  const suiteRaw = 'suite' in parsed ? (parsed as { suite?: unknown }).suite : undefined;
  const requiresNetworkRaw =
    'requiresNetwork' in parsed
      ? (parsed as { requiresNetwork?: unknown }).requiresNetwork
      : undefined;
  const allowedSandboxKindsRaw =
    'allowedSandboxKinds' in parsed
      ? (parsed as { allowedSandboxKinds?: unknown }).allowedSandboxKinds
      : undefined;
  const iterationBudgetRaw =
    'iterationBudget' in parsed
      ? (parsed as { iterationBudget?: unknown }).iterationBudget
      : undefined;
  const timeoutMsRaw =
    'timeoutMs' in parsed
      ? (parsed as { timeoutMs?: unknown }).timeoutMs
      : undefined;
  let allowedSandboxKinds: readonly string[] | undefined;
  if (allowedSandboxKindsRaw !== undefined) {
    if (!Array.isArray(allowedSandboxKindsRaw) || !allowedSandboxKindsRaw.every((v) => typeof v === 'string')) {
      throw new Error(`task metadata allowedSandboxKinds must be a string[] (${path})`);
    }
    allowedSandboxKinds = allowedSandboxKindsRaw;
  }
  return {
    suite: suiteRaw === 'fixture' || suiteRaw === 'real' ? suiteRaw : undefined,
    requiresNetwork: typeof requiresNetworkRaw === 'boolean' ? requiresNetworkRaw : undefined,
    allowedSandboxKinds,
    iterationBudget:
      typeof iterationBudgetRaw === 'number' && Number.isInteger(iterationBudgetRaw) && iterationBudgetRaw > 0
        ? iterationBudgetRaw
        : undefined,
    timeoutMs:
      typeof timeoutMsRaw === 'number' && Number.isInteger(timeoutMsRaw) && timeoutMsRaw > 0
        ? timeoutMsRaw
        : undefined,
  };
}

function readSafe(path: string): string | null {
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function extractPromptFromReadme(text: string): string | null {
  const promptIdx = text.search(/^##\s+Prompt/im);
  if (promptIdx === -1) return null;
  const after = text.slice(promptIdx);
  const fenceStart = after.indexOf('```');
  if (fenceStart === -1) return null;
  const afterFence = after.slice(fenceStart + 3);
  const newlineAfterLang = afterFence.indexOf('\n');
  if (newlineAfterLang === -1) return null;
  const fenceEnd = afterFence.indexOf('```', newlineAfterLang);
  if (fenceEnd === -1) return null;
  return afterFence.slice(newlineAfterLang + 1, fenceEnd).trim();
}

function collectFixtureFiles(repoDir: string): ReadonlyArray<{ path: string; content: string }> {
  const files: { path: string; content: string }[] = [];
  function walk(dir: string, rel: string): void {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const childRel = rel.length === 0 ? e.name : `${rel}/${e.name}`;
      const childAbs = join(dir, e.name);
      if (e.isDirectory()) walk(childAbs, childRel);
      else files.push({ path: childRel, content: readFileSync(childAbs, 'utf8') });
    }
  }
  walk(repoDir, '');
  return files;
}

function parseTurnsJson(path: string): readonly ScriptedTurn[] {
  if (!existsSync(path)) return [];
  const raw = readFileSync(path, 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    throw new Error(`turns.json is not valid JSON (${path}): ${detail}`);
  }
  if (!Array.isArray(parsed)) {
    throw new Error(`turns.json must be an array of turns (${path})`);
  }
  const out: ScriptedTurn[] = [];
  for (const t of parsed) {
    if (typeof t !== 'object' || t === null) {
      throw new Error(`turns.json entry is not an object (${path})`);
    }
    if (!('text' in t) || typeof (t as { text: unknown }).text !== 'string') {
      throw new Error(`turns.json entry missing required 'text' string field (${path})`);
    }
    const text = (t as { text: string }).text;
    const expectRaw = 'expect' in t ? (t as { expect: unknown }).expect : undefined;
    out.push(typeof expectRaw === 'string' ? { text, expect: expectRaw } : { text });
  }
  return out;
}
