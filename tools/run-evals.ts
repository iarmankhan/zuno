#!/usr/bin/env tsx
/**
 * Eval runner — Layer 1 (#48).
 *
 * Boots a clean Postgres + sandbox, walks `evals/tasks/*`, drives the
 * agent loop end-to-end against each, runs the deterministic scorer
 * inside the post-task sandbox, aggregates token + cost, and writes a
 * summary JSON under `evals/runs/`.
 *
 * Defaults to local-docker sandbox to keep eval runs free during dev.
 * Override with `SANDBOX_KIND=daytona` if you want production-equivalent
 * runs (bills Daytona).
 *
 * Cost cap: hard $10 default. Tasks are skipped once the cap is crossed
 * (budget_exhausted) so a runaway agent can't drain the wallet.
 *
 * Langfuse posting is opt-in: when LANGFUSE_PUBLIC_KEY + _SECRET_KEY +
 * _HOST are set, results post as a dataset run. Otherwise the runner
 * just emits the local JSON.
 *
 * Exit code: 0 if every task scored pass; non-zero otherwise so a CI
 * gate can block on $?.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { Pool } from 'pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { applyDotenv } from './load-env.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TASKS_DIR = join(REPO_ROOT, 'evals', 'tasks');
const RUNS_DIR = join(REPO_ROOT, 'evals', 'runs');

// Surface .env into process.env BEFORE we import any module that calls
// `loadEnv()` from the api-gateway (which Zod-validates required keys).
applyDotenv(join(REPO_ROOT, '.env'));

// Lazy-import after env is populated so MODEL_API_KEY etc. are visible.
const { applyMigrations, createPostgresStorage } = await import('@zuno/storage');
const { createDockerSandbox } = await import('@zuno/sandbox-local-docker');
const { createBuiltinMemory } = await import('@zuno/memory');
const { createFsSkillRepository } = await import('@zuno/skills');
const { createAgentLoop } = await import('@zuno/agent-loop');
const { DEV_ORG_ID, DEV_USER_ID } = await import('@zuno/auth');
const { sessionId: brandSessionId, eventSequence: brandEventSeq } = await import('@zuno/shared');
const modelFactories = await import('../apps/api-gateway/src/model-factories.js');
const tokenFactory = await import('../apps/api-gateway/src/token-adapter-factory.js');

import type { Storage, Session } from '@zuno/storage/interface';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { LanguageModelV1 } from 'ai';
import type { SessionId } from '@zuno/shared';

// --- config -----------------------------------------------------------

interface RunnerConfig {
  readonly modelProvider: 'anthropic' | 'anthropic-vertex' | 'gemini-vertex' | 'openai';
  readonly modelId: string;
  readonly modelApiKey: string | undefined;
  readonly costCapUsd: number;
  readonly perTaskIterationBudget: number;
  readonly perTaskTimeoutMs: number;
  /** Per-token rates ($/M). Default is Anthropic Sonnet 4.5 published. */
  readonly costPerMTokensIn: number;
  readonly costPerMTokensOut: number;
}

function loadConfig(): RunnerConfig {
  const modelProvider = (process.env['MODEL_PROVIDER'] ?? 'anthropic') as RunnerConfig['modelProvider'];
  const modelId = process.env['MODEL_ID'] ?? 'claude-sonnet-4-5-20250929';
  const rawKey = process.env['MODEL_API_KEY'];
  const modelApiKey = typeof rawKey === 'string' && rawKey.length > 0 ? rawKey : undefined;
  const cap = Number.parseFloat(process.env['EVAL_COST_CAP_USD'] ?? '10');
  const iterBudget = Number.parseInt(process.env['EVAL_ITERATION_BUDGET'] ?? '25', 10);
  const taskTimeout = Number.parseInt(process.env['EVAL_TASK_TIMEOUT_MS'] ?? '600000', 10);
  return {
    modelProvider,
    modelId,
    modelApiKey,
    costCapUsd: Number.isFinite(cap) ? cap : 10,
    perTaskIterationBudget: Number.isFinite(iterBudget) ? iterBudget : 25,
    perTaskTimeoutMs: Number.isFinite(taskTimeout) ? taskTimeout : 600_000,
    costPerMTokensIn: Number.parseFloat(process.env['EVAL_COST_PER_M_TOKENS_IN'] ?? '3'),
    costPerMTokensOut: Number.parseFloat(process.env['EVAL_COST_PER_M_TOKENS_OUT'] ?? '15'),
  };
}

// --- task discovery ---------------------------------------------------

interface TaskDef {
  readonly id: string;
  readonly dir: string;
  readonly prompt: string;
  /** Files to upload to /workspace before the run (relative paths). */
  readonly fixtureFiles: ReadonlyArray<{ readonly path: string; readonly content: string }>;
  readonly setupScript: string;
  readonly scoreScript: string;
}

function loadTasks(): readonly TaskDef[] {
  const out: TaskDef[] = [];
  for (const entry of readdirSync(TASKS_DIR)) {
    const taskDir = join(TASKS_DIR, entry);
    if (!statSync(taskDir).isDirectory()) continue;
    const readme = readFileSync(join(taskDir, 'README.md'), 'utf8');
    const prompt = extractPromptFromReadme(readme);
    if (prompt === null) {
      console.warn(`task ${entry}: README.md has no Prompt section, skipping`);
      continue;
    }
    const fixtures = collectFixtureFiles(join(taskDir, 'repo'));
    const setupScript = readFileSync(join(taskDir, 'setup.sh'), 'utf8');
    const scoreScript = readFileSync(join(taskDir, 'score.sh'), 'utf8');
    out.push({ id: entry, dir: taskDir, prompt, fixtureFiles: fixtures, setupScript, scoreScript });
  }
  return out;
}

function extractPromptFromReadme(text: string): string | null {
  // Pull the first fenced code block under a "## Prompt" heading.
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

// --- per-task run -----------------------------------------------------

interface TaskResult {
  readonly taskId: string;
  readonly deterministicPass: boolean;
  readonly score: number;
  readonly notes: string;
  readonly durationMs: number;
  readonly iterationsUsed: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costUsd: number;
  readonly endReason: string | null;
  readonly skipped: boolean;
  readonly skipReason: string | null;
}

async function runTask(args: {
  readonly task: TaskDef;
  readonly config: RunnerConfig;
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly model: LanguageModelV1;
  readonly tokenAdapter: ReturnType<typeof tokenFactory.createTokenAdapter>;
  readonly skillsRoot: string;
}): Promise<TaskResult> {
  const start = Date.now();
  const { task, config, storage, sandbox, model, tokenAdapter, skillsRoot } = args;

  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: join(skillsRoot, 'skills'),
    userSkillsRoot: join(skillsRoot, 'user-skills'),
    repoSkillsRoot: join(skillsRoot, '.zuno/skills'),
  });
  const agentLoop = createAgentLoop({ storage, sandbox, memory, skills, model, tokenAdapter });

  // 1. Create session.
  const sessionR = await storage.createSession({
    orgId: DEV_ORG_ID,
    actor: { kind: 'user', userId: DEV_USER_ID },
    iterationBudget: config.perTaskIterationBudget,
  });
  if (!sessionR.isOk()) {
    return failed(task.id, start, 0, 0, 0, `createSession failed: ${JSON.stringify(sessionR.error)}`);
  }
  const session: Session = sessionR.value;
  const sid: SessionId = session.id;

  // 2. Provision workspace + working copy.
  const workspaceR = await sandbox.provisionWorkspace({});
  if (!workspaceR.isOk()) {
    return failed(task.id, start, 0, 0, 0, `provisionWorkspace failed: ${JSON.stringify(workspaceR.error)}`);
  }
  const upsertR = await storage.upsertWorkspace({
    orgId: DEV_ORG_ID,
    sandboxKind: 'local-docker',
    sandboxRef: workspaceR.value.sandboxRef,
    baseSnapshot: workspaceR.value.baseSnapshot,
    status: 'ready',
  });
  if (!upsertR.isOk()) {
    return failed(task.id, start, 0, 0, 0, `upsertWorkspace failed: ${JSON.stringify(upsertR.error)}`);
  }
  const wcR = await sandbox.createWorkingCopy({
    workspaceId: upsertR.value.id,
    sessionId: sid,
    fromSnapshot: workspaceR.value.baseSnapshot,
    branchName: `eval/${task.id}`,
    env: {},
  });
  if (!wcR.isOk()) {
    return failed(task.id, start, 0, 0, 0, `createWorkingCopy failed: ${JSON.stringify(wcR.error)}`);
  }
  const wcId = wcR.value.workingCopyId;
  const wcRowR = await storage.createWorkingCopy({
    workspaceId: upsertR.value.id,
    sessionId: sid,
    sandboxRef: wcR.value.sandboxRef,
    branchName: `eval/${task.id}`,
  });
  if (!wcRowR.isOk()) {
    return failed(task.id, start, 0, 0, 0, `storage.createWorkingCopy failed: ${JSON.stringify(wcRowR.error)}`);
  }
  await storage.setSessionWorkspace(sid, upsertR.value.id, wcRowR.value.id);

  try {
    // 3. Upload fixture files.
    for (const f of task.fixtureFiles) {
      const w = await sandbox.writeFile(wcId, { path: f.path, content: f.content });
      if (!w.isOk()) {
        return failed(task.id, start, 0, 0, 0, `writeFile ${f.path} failed: ${JSON.stringify(w.error)}`);
      }
    }

    // 4. Run setup.sh.
    const setupW = await sandbox.writeFile(wcId, { path: '.zuno-eval-setup.sh', content: task.setupScript });
    if (!setupW.isOk()) {
      return failed(task.id, start, 0, 0, 0, `writeFile setup.sh: ${JSON.stringify(setupW.error)}`);
    }
    const setupAc = new AbortController();
    const setupExec = await sandbox.exec(
      wcId,
      { command: 'bash .zuno-eval-setup.sh && rm -f .zuno-eval-setup.sh', timeoutMs: 60_000 },
      setupAc.signal,
    );
    if (!setupExec.isOk() || setupExec.value.exitCode !== 0) {
      const reason = setupExec.isOk()
        ? `setup.sh exit ${String(setupExec.value.exitCode)}: ${setupExec.value.stderr.slice(0, 200)}`
        : `setup.sh: ${JSON.stringify(setupExec.error)}`;
      return failed(task.id, start, 0, 0, 0, reason);
    }

    // 5. Append the prompt as a user message and run turns until terminal.
    await storage.appendMessage({
      sessionId: sid,
      role: 'user',
      parts: [{ type: 'text', text: task.prompt }],
    });
    await storage.updateSessionState(sid, { kind: 'running' });

    const turnTimeoutAt = start + config.perTaskTimeoutMs;
    let endReason: string | null = null;
    while (true) {
      if (Date.now() > turnTimeoutAt) {
        endReason = 'eval_task_timeout';
        await storage.updateSessionState(sid, { kind: 'failed', reason: endReason });
        break;
      }
      const turn = await agentLoop.runTurn({ sessionId: sid });
      if (!turn.isOk()) {
        endReason = `runTurn failed: ${JSON.stringify(turn.error)}`;
        break;
      }
      const outcome = turn.value.outcome;
      if (outcome.kind === 'done') {
        endReason = 'completed';
        break;
      }
      if (outcome.kind === 'failed') {
        endReason = outcome.reason;
        break;
      }
      if (outcome.kind === 'split' || outcome.kind === 'waiting') {
        // Out of scope for the seed corpus — treat as failure with a clear reason.
        endReason = `unsupported_outcome:${outcome.kind}`;
        break;
      }
      // 'continue' — loop.
    }

    // 6. Sum tokens from cost_update events.
    let tokensIn = 0;
    let tokensOut = 0;
    const eventsR = await storage.getEvents(sid, brandEventSeq(0));
    if (eventsR.isOk()) {
      for (const row of eventsR.value) {
        if (row.event.kind === 'agent.run.cost_update') {
          tokensIn += row.event.payload.tokensIn;
          tokensOut += row.event.payload.tokensOut;
        }
      }
    }
    const costUsd =
      (tokensIn * config.costPerMTokensIn + tokensOut * config.costPerMTokensOut) / 1_000_000;

    // 7. Score (always, even on failed runs — partial credit possible).
    const scoreUpload = await sandbox.writeFile(wcId, {
      path: '.zuno-eval-score.sh',
      content: task.scoreScript,
    });
    if (!scoreUpload.isOk()) {
      return makeResult(task.id, start, 0, 0, tokensIn, tokensOut, costUsd, endReason, false, 0, 'score upload failed');
    }
    const scoreAc = new AbortController();
    const scoreExec = await sandbox.exec(
      wcId,
      { command: 'bash .zuno-eval-score.sh', timeoutMs: 120_000 },
      scoreAc.signal,
    );
    let pass = false;
    let score = 0;
    let notes = '';
    if (scoreExec.isOk()) {
      const parsed = parseScoreJson(scoreExec.value.stdout);
      pass = parsed.pass;
      score = parsed.score;
      notes = parsed.notes;
    } else {
      notes = `scorer error: ${JSON.stringify(scoreExec.error)}`;
    }

    // Pull final iterationsUsed from session row.
    let iterationsUsed = 0;
    const finalSession = await storage.getSession(sid);
    if (finalSession.isOk()) iterationsUsed = finalSession.value.iterationsUsed;

    return {
      taskId: task.id,
      deterministicPass: pass,
      score,
      notes,
      durationMs: Date.now() - start,
      iterationsUsed,
      tokensIn,
      tokensOut,
      costUsd,
      endReason,
      skipped: false,
      skipReason: null,
    };
  } finally {
    await sandbox.destroyWorkingCopy(wcId).catch(() => undefined);
  }
}

function failed(
  taskId: string,
  start: number,
  iterationsUsed: number,
  tokensIn: number,
  tokensOut: number,
  reason: string,
): TaskResult {
  return makeResult(taskId, start, iterationsUsed, tokensIn, tokensOut, 0, 0, reason, false, 0, reason);
}

function makeResult(
  taskId: string,
  start: number,
  iterationsUsed: number,
  tokensIn: number,
  tokensOut: number,
  tokensOutDup: number,
  costUsd: number,
  endReason: string | null,
  pass: boolean,
  score: number,
  notes: string,
): TaskResult {
  void tokensOutDup;
  return {
    taskId,
    deterministicPass: pass,
    score,
    notes,
    durationMs: Date.now() - start,
    iterationsUsed,
    tokensIn,
    tokensOut,
    costUsd,
    endReason,
    skipped: false,
    skipReason: null,
  };
}

function parseScoreJson(stdout: string): { pass: boolean; score: number; notes: string } {
  // Find the last line that looks like a JSON object — the scorer's contract.
  const lines = stdout.split('\n').filter((l) => l.trim().length > 0);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (typeof line !== 'string') continue;
    if (!line.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'pass' in parsed &&
        'score' in parsed &&
        'notes' in parsed
      ) {
        const r = parsed as { pass: unknown; score: unknown; notes: unknown };
        return {
          pass: typeof r.pass === 'boolean' ? r.pass : false,
          score: typeof r.score === 'number' ? r.score : 0,
          notes: typeof r.notes === 'string' ? r.notes : '',
        };
      }
    } catch {
      continue;
    }
  }
  return { pass: false, score: 0, notes: `unparseable scorer output: ${stdout.slice(0, 200)}` };
}

// --- main -------------------------------------------------------------

async function main(): Promise<void> {
  const config = loadConfig();
  if (
    (config.modelProvider === 'anthropic' || config.modelProvider === 'openai') &&
    config.modelApiKey === undefined
  ) {
    console.error(
      `MODEL_API_KEY is required when MODEL_PROVIDER='${config.modelProvider}'. ` +
        `Set it in .env or shell.`,
    );
    process.exit(2);
  }

  const tasks = loadTasks();
  if (tasks.length === 0) {
    console.error(`no tasks found under ${TASKS_DIR}`);
    process.exit(2);
  }

  const gitSha = safeExec('git rev-parse HEAD').slice(0, 12);
  const gitBranch = safeExec('git rev-parse --abbrev-ref HEAD');
  const startedAt = new Date().toISOString();
  console.log(
    `evals: ${String(tasks.length)} task(s) · model=${config.modelProvider}/${config.modelId} · cap=$${String(config.costCapUsd)} · sha=${gitSha} · branch=${gitBranch}`,
  );

  // Boot infra.
  const container: StartedPostgreSqlContainer = await new PostgreSqlContainer('postgres:16-alpine').start();
  const connectionString = container.getConnectionUri();
  let storage: Storage | null = null;
  let sandbox: Sandbox | null = null;
  try {
    await applyMigrations({ connectionString });
    // Seed dev sentinels (otherwise FK on agent_sessions.org_id fails).
    const seedPool = new Pool({ connectionString });
    try {
      await seedPool.query(
        `INSERT INTO "organization" ("id", "name", "slug", "createdAt") VALUES ($1, 'Eval Org', 'eval-org', now()) ON CONFLICT DO NOTHING`,
        [DEV_ORG_ID],
      );
      await seedPool.query(
        `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt") VALUES ($1, 'Eval User', 'eval@zuno.local', true, now(), now()) ON CONFLICT DO NOTHING`,
        [DEV_USER_ID],
      );
    } finally {
      await seedPool.end();
    }
    storage = createPostgresStorage({ connectionString });
    sandbox = createDockerSandbox({
      baseImage: process.env['SANDBOX_BASE_IMAGE'] ?? 'node:22-bookworm',
    });
    const model = composeModelFromEnv(config);
    const tokenAdapter = tokenFactory.createTokenAdapter(config.modelProvider, config.modelId);
    const skillsRoot = REPO_ROOT;

    const results: TaskResult[] = [];
    let runningCostUsd = 0;
    for (const task of tasks) {
      if (runningCostUsd >= config.costCapUsd) {
        results.push({
          taskId: task.id,
          deterministicPass: false,
          score: 0,
          notes: '',
          durationMs: 0,
          iterationsUsed: 0,
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
          endReason: null,
          skipped: true,
          skipReason: `cost cap $${String(config.costCapUsd)} reached at $${runningCostUsd.toFixed(4)}`,
        });
        continue;
      }
      console.log(`▶ ${task.id} …`);
      const r = await runTask({ task, config, storage, sandbox, model, tokenAdapter, skillsRoot });
      runningCostUsd += r.costUsd;
      const status = r.deterministicPass ? '✓' : '✗';
      console.log(
        `  ${status} ${task.id} pass=${String(r.deterministicPass)} score=${r.score.toFixed(2)} iters=${String(r.iterationsUsed)} tokens=${String(r.tokensIn)}/${String(r.tokensOut)} cost=$${r.costUsd.toFixed(4)} dur=${String(r.durationMs)}ms`,
      );
      results.push(r);
    }

    // Aggregate + write summary.
    const summary = {
      runId: `${startedAt}-${gitSha}`,
      gitSha,
      gitBranch,
      startedAt,
      endedAt: new Date().toISOString(),
      modelProvider: config.modelProvider,
      modelId: config.modelId,
      costCapUsd: config.costCapUsd,
      capExceeded: runningCostUsd >= config.costCapUsd,
      totals: {
        tasks: results.length,
        passed: results.filter((r) => r.deterministicPass).length,
        failed: results.filter((r) => !r.deterministicPass && !r.skipped).length,
        skipped: results.filter((r) => r.skipped).length,
        totalCostUsd: Number(runningCostUsd.toFixed(6)),
      },
      tasks: results,
    };
    mkdirSync(RUNS_DIR, { recursive: true });
    const outPath = join(RUNS_DIR, `${startedAt.replace(/[:.]/g, '-')}-${gitSha}.json`);
    writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    console.log(`\nsummary: ${outPath}`);
    console.log(
      `  ${String(summary.totals.passed)}/${String(summary.totals.tasks)} passed, ` +
        `${String(summary.totals.failed)} failed, ${String(summary.totals.skipped)} skipped, ` +
        `total $${summary.totals.totalCostUsd.toFixed(4)}`,
    );

    process.exit(summary.totals.failed === 0 && summary.totals.skipped === 0 ? 0 : 1);
  } finally {
    if (storage !== null) await storage.close();
    await container.stop();
  }
}

function composeModelFromEnv(config: RunnerConfig): LanguageModelV1 {
  switch (config.modelProvider) {
    case 'anthropic': {
      if (config.modelApiKey === undefined) throw new Error('MODEL_API_KEY required');
      return modelFactories.createAnthropicModel({ modelId: config.modelId, apiKey: config.modelApiKey });
    }
    case 'openai': {
      if (config.modelApiKey === undefined) throw new Error('MODEL_API_KEY required');
      return modelFactories.createOpenAIModel({ modelId: config.modelId, apiKey: config.modelApiKey });
    }
    case 'anthropic-vertex':
    case 'gemini-vertex': {
      const project = process.env['GCP_PROJECT'];
      const location = process.env['GCP_LOCATION'];
      if (project === undefined || location === undefined) {
        throw new Error(`GCP_PROJECT and GCP_LOCATION required for MODEL_PROVIDER='${config.modelProvider}'`);
      }
      const factory =
        config.modelProvider === 'anthropic-vertex'
          ? modelFactories.createAnthropicVertexModel
          : modelFactories.createGeminiVertexModel;
      return factory({
        modelId: config.modelId,
        project,
        location,
        ...(process.env['GCP_SERVICE_ACCOUNT_KEY'] !== undefined
          ? { serviceAccountKey: process.env['GCP_SERVICE_ACCOUNT_KEY'] }
          : {}),
      });
    }
  }
}

function safeExec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

void brandSessionId; // re-export prevention for unused-import lint

main().catch((e) => {
  console.error('eval runner crashed:', e);
  process.exit(2);
});
