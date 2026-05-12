#!/usr/bin/env tsx
/**
 * Eval runner — Layer 1 (#48 + #54).
 *
 * Walks `evals/tasks/*`, drives the agent loop end-to-end against each,
 * runs deterministic scorers, optionally invokes an LLM-judge, and writes
 * a summary JSON under `evals/runs/`. On task failure, the post-run state
 * lands under `evals/results/<runId>/<taskId>/` for offline replay — same
 * data shape as a real-session post-mortem.
 *
 * CLI flags (#54):
 *   --fast            deterministic-only; $1 / 5min caps; default for
 *                     `pnpm ci` and the optional pre-push hook.
 *   --task <id>       run a single task by directory name
 *   --record          overwrite evals/baseline.json after a passing run
 *   --against <ref>   compare against the baseline recorded at this git ref
 *
 * Defaults to local-docker sandbox to keep eval runs free during dev.
 * Override with `SANDBOX_KIND=daytona` for production-equivalent runs.
 *
 * Cost cap is enforced at every task boundary; tasks past the cap are
 * marked skipped. Exit code: 0 if every task scored pass; non-zero
 * otherwise so the local gate (and any future CI) can block on $?.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { applyDotenv } from './load-env.js';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TASKS_DIR = join(REPO_ROOT, 'evals', 'tasks');
const JUDGES_DIR = join(REPO_ROOT, 'evals', 'judges');
const RUNS_DIR = join(REPO_ROOT, 'evals', 'runs');
const RESULTS_DIR = join(REPO_ROOT, 'evals', 'results');
const BASELINE_PATH = join(REPO_ROOT, 'evals', 'baseline.json');

// Apply .env BEFORE importing api-gateway modules that Zod-validate env.
applyDotenv(join(REPO_ROOT, '.env'));

import { loadConfig, parseArgs, printUsage } from './evals/config.js';
import { writeDiagnosis } from './evals/diagnostics.js';
import { loadTasks } from './evals/tasks.js';
import { runTask } from './evals/runner.js';
import { bootInfra } from './evals/infra.js';
import type { RunSummary, TaskResult } from './evals/types.js';

interface BaselineEntry {
  readonly taskId: string;
  readonly deterministicPass: boolean;
  readonly judgeScore: number | null;
}
interface BaselineFile {
  readonly gitSha: string;
  readonly recordedAt: string;
  readonly tasks: readonly BaselineEntry[];
}

const SANDBOX_KIND = process.env['SANDBOX_KIND'] ?? 'local-docker';

async function main(): Promise<void> {
  let parsedArgs;
  try {
    parsedArgs = parseArgs(process.argv.slice(2));
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    console.error(`error: ${detail}`);
    printUsage();
    process.exit(2);
  }
  const config = loadConfig(parsedArgs);

  if (
    (config.modelProvider === 'anthropic' || config.modelProvider === 'openai') &&
    config.modelApiKey === undefined
  ) {
    console.error(
      `MODEL_API_KEY is required when MODEL_PROVIDER='${config.modelProvider}'. Set in .env or shell.`,
    );
    process.exit(2);
  }

  const allTasks = loadTasks(TASKS_DIR, JUDGES_DIR);
  const tasks = allTasks.filter((t) => {
    if (config.onlyTaskId !== null && t.id !== config.onlyTaskId) return false;
    if (config.suite !== 'all' && t.suite !== config.suite) return false;
    if (t.allowedSandboxKinds !== null && !t.allowedSandboxKinds.includes(SANDBOX_KIND)) return false;
    return true;
  });
  if (tasks.length === 0) {
    if (config.onlyTaskId !== null) {
      console.error(`task '${config.onlyTaskId}' not found under ${TASKS_DIR}`);
    } else {
      console.error(`no tasks found under ${TASKS_DIR} for suite='${config.suite}' sandbox='${SANDBOX_KIND}'`);
    }
    process.exit(2);
  }

  const gitSha = safeExec('git rev-parse HEAD').slice(0, 12);
  const gitBranch = safeExec('git rev-parse --abbrev-ref HEAD');
  const startedAt = new Date().toISOString();
  const runId = `${startedAt.replace(/[:.]/g, '-')}-${gitSha}`;

  console.log(
    `evals: mode=${config.mode.kind} suite=${config.suite} tasks=${String(tasks.length)} sandbox=${SANDBOX_KIND} model=${config.modelProvider}/${config.modelId} cap=$${String(config.costCapUsd)} sha=${gitSha} branch=${gitBranch}`,
  );

  const infra = await bootInfra(config);
  try {
    const results: TaskResult[] = [];
    let runningCostUsd = 0;
    const runStart = Date.now();
    for (const task of tasks) {
      const walltimeMs = Date.now() - runStart;
      if (walltimeMs >= config.walltimeCapMs) {
        results.push(skipped(task.id, `walltime cap ${String(config.walltimeCapMs)}ms reached`));
        continue;
      }
      if (runningCostUsd >= config.costCapUsd) {
        results.push(skipped(task.id, `cost cap $${String(config.costCapUsd)} reached`));
        continue;
      }
      console.log(`▶ ${task.id} …`);
      const r = await runTaskWithRetries({
        task,
        config,
        storage: infra.storage,
        sandbox: infra.sandbox,
        model: infra.model,
        judgeModels: infra.judgeModels,
        tokenAdapter: infra.tokenAdapter,
        skillsRoot: REPO_ROOT,
        runId,
        resultsRoot: RESULTS_DIR,
      });
      runningCostUsd += r.costUsd + (r.judge?.costUsd ?? 0);
      const status = passOf(r) ? '✓' : '✗';
      const judgeBit =
        r.judge !== null ? ` judge=${String(r.judge.score)}/100 ${r.judge.pass ? '✓' : '✗'}` : '';
      const retryBit =
        r.attemptsUsed > 1 ? ` attempts=${String(r.attemptsUsed)} retries=${JSON.stringify(r.retryReasons)}` : '';
      console.log(
        `  ${status} ${task.id} det=${String(r.deterministic.pass)} score=${r.deterministic.score.toFixed(2)}${judgeBit} iters=${String(r.iterationsUsed)} tokens=${String(r.tokensIn)}/${String(r.tokensOut)} cost=$${r.costUsd.toFixed(4)} dur=${String(r.durationMs)}ms${retryBit}`,
      );
      if (r.artifactDir !== null) {
        console.log(`    artifacts: ${r.artifactDir}`);
      }
      results.push(r);
    }

    const summary = buildSummary(results, runId, gitSha, gitBranch, startedAt, config, runningCostUsd, runStart);
    mkdirSync(RUNS_DIR, { recursive: true });
    const outPath = join(RUNS_DIR, `${runId}.json`);
    writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n', 'utf8');
    const diagnosis = writeDiagnosis(outPath, summary);
    console.log(`\nsummary: ${outPath}`);
    console.log(`diagnosis: ${diagnosis.diagnosisPath}`);
    console.log(
      `  ${String(summary.totals.passed)}/${String(summary.totals.tasks)} passed, ${String(summary.totals.failed)} failed, ${String(summary.totals.skipped)} skipped, total $${summary.totals.totalCostUsd.toFixed(4)}, walltime ${String(summary.totals.walltimeMs)}ms`,
    );

    let regressed = 0;
    if (config.againstRef !== null) {
      regressed = compareAgainstBaseline(results, config.againstRef);
    }

    // Write the PR-comment markdown next to the JSON summary so the
    // workflow's create-or-update-comment step has a body file to post.
    writeFileSync(join(RUNS_DIR, '_comment.md'), renderCommentMarkdown(summary, regressed), 'utf8');

    if (config.recordBaseline && summary.totals.failed === 0 && summary.totals.skipped === 0) {
      writeBaseline(results, gitSha);
      console.log(`baseline written: ${BASELINE_PATH}`);
    }

    process.exit(summary.totals.failed === 0 && summary.totals.skipped === 0 && regressed === 0 ? 0 : 1);
  } finally {
    await infra.stop();
  }
}

function passOf(r: TaskResult): boolean {
  if (!r.deterministic.pass) return false;
  if (r.judge !== null && !r.judge.pass) return false;
  return true;
}

function skipped(taskId: string, reason: string): TaskResult {
  return {
    taskId,
    deterministic: { pass: false, score: 0, notes: reason },
    judge: null,
    durationMs: 0,
    iterationsUsed: 0,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    endReason: null,
    skipped: true,
    skipReason: reason,
    attemptsUsed: 1,
    retryReasons: [],
    artifactDir: null,
  };
}

function taskCrashed(taskId: string, detail: string): TaskResult {
  return {
    taskId,
    deterministic: { pass: false, score: 0, notes: `task crashed: ${detail}` },
    judge: null,
    durationMs: 0,
    iterationsUsed: 0,
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    endReason: 'runner_crashed',
    skipped: false,
    skipReason: null,
    attemptsUsed: 1,
    retryReasons: [],
    artifactDir: null,
  };
}

async function runTaskWithRetries(input: Parameters<typeof runTask>[0]): Promise<TaskResult> {
  const retryReasons: string[] = [];
  const maxAttempts = 1 + input.config.transientTaskRetryCount;
  let last: TaskResult | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let result: TaskResult;
    try {
      result = await runTask(input);
    } catch (e) {
      const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      console.error(`  task crashed: ${detail}`);
      result = taskCrashed(input.task.id, detail);
    }
    last = result;
    if (!shouldRetryTransientTaskFailure(result) || attempt >= maxAttempts) {
      return {
        ...result,
        attemptsUsed: attempt,
        retryReasons,
      };
    }
    const reason = summarizeRetryReason(result);
    retryReasons.push(reason);
    console.log(
      `  transient failure, retrying ${input.task.id} in ${String(input.config.transientTaskRetryDelayMs)}ms: ${reason}`,
    );
    await sleep(input.config.transientTaskRetryDelayMs);
  }

  return {
    ...(last ?? taskCrashed(input.task.id, 'retry loop exited without result')),
    attemptsUsed: maxAttempts,
    retryReasons,
  };
}

function shouldRetryTransientTaskFailure(result: TaskResult): boolean {
  const notes = result.deterministic.notes.toLowerCase();
  const endReason = (result.endReason ?? '').toLowerCase();
  const judgeReasoning = result.judge?.reasoning.toLowerCase() ?? '';
  const judgeMemberReasoning =
    result.judge?.judges.map((judge) => judge.reasoning.toLowerCase()).join(' ') ?? '';
  return containsTransientMarker(`${notes}\n${endReason}\n${judgeReasoning}\n${judgeMemberReasoning}`);
}

function summarizeRetryReason(result: TaskResult): string {
  return `${result.endReason ?? '(no end reason)'}: ${result.deterministic.notes}`.slice(0, 240);
}

function containsTransientMarker(text: string): boolean {
  return [
    'headers timeout',
    'resource_exhausted',
    'rate limit',
    'rate_limited',
    'enotfound',
    'econnreset',
    'cannot connect to api',
    'aiplatform.googleapis.com',
    'app.daytona.io',
    'dns',
    'service unavailable',
    'no output generated',
    'model_failed',
  ].some((needle) => text.includes(needle));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildSummary(
  results: readonly TaskResult[],
  runId: string,
  gitSha: string,
  gitBranch: string,
  startedAt: string,
  config: ReturnType<typeof loadConfig>,
  runningCostUsd: number,
  runStart: number,
): RunSummary {
  return {
    runId,
    gitSha,
    gitBranch,
    startedAt,
    endedAt: new Date().toISOString(),
    mode: config.mode.kind,
    suite: config.suite,
    modelProvider: config.modelProvider,
    modelId: config.modelId,
    costCapUsd: config.costCapUsd,
    capExceeded: runningCostUsd >= config.costCapUsd,
    totals: {
      tasks: results.length,
      passed: results.filter(passOf).length,
      failed: results.filter((r) => !passOf(r) && !r.skipped).length,
      skipped: results.filter((r) => r.skipped).length,
      totalCostUsd: Number(runningCostUsd.toFixed(6)),
      walltimeMs: Date.now() - runStart,
    },
    tasks: results,
  };
}

function compareAgainstBaseline(results: readonly TaskResult[], ref: string): number {
  const baseline = loadBaselineAtRef(ref);
  if (baseline === null) {
    return 0;
  }
  const byId = new Map(baseline.tasks.map((t) => [t.taskId, t]));
  let regressed = 0;
  for (const r of results) {
    const b = byId.get(r.taskId);
    if (b === undefined) continue;
    if (b.deterministicPass && !r.deterministic.pass) {
      console.warn(`regression: ${r.taskId} was passing in baseline (${baseline.gitSha}); now fails`);
      regressed += 1;
    }
    if (
      r.judge !== null &&
      b.judgeScore !== null &&
      r.judge.score < b.judgeScore - 5
    ) {
      console.warn(
        `regression: ${r.taskId} judge score ${String(r.judge.score)} < baseline ${String(b.judgeScore)} - 5`,
      );
      regressed += 1;
    }
  }
  return regressed;
}

function loadBaselineAtRef(ref: string): BaselineFile | null {
  const spec = `${ref}:evals/baseline.json`;
  let raw = '';
  try {
    raw = execSync(`git show ${shellQuote(spec)}`, {
      encoding: 'utf8',
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    if (!existsSync(BASELINE_PATH)) {
      console.warn(`warning: baseline not found at git ref '${ref}' or local ${BASELINE_PATH}; skipping comparison`);
      return null;
    }
    raw = readFileSync(BASELINE_PATH, 'utf8');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    console.warn(`warning: baseline JSON is invalid for ref '${ref}'; skipping comparison`);
    return null;
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('tasks' in parsed) ||
    !Array.isArray((parsed as { tasks?: unknown }).tasks)
  ) {
    console.warn(`warning: baseline JSON has unexpected shape for ref '${ref}'; skipping comparison`);
    return null;
  }
  return parsed as BaselineFile;
}

function writeBaseline(results: readonly TaskResult[], gitSha: string): void {
  const baseline: BaselineFile = {
    gitSha,
    recordedAt: new Date().toISOString(),
    tasks: results.map((r) => ({
      taskId: r.taskId,
      deterministicPass: r.deterministic.pass,
      judgeScore: r.judge?.score ?? null,
    })),
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2) + '\n', 'utf8');
}

function safeExec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

function renderCommentMarkdown(summary: RunSummary, regressed: number): string {
  const status = summary.totals.failed === 0 && summary.totals.skipped === 0 && regressed === 0 ? '✅' : '❌';
  const lines: string[] = [];
  lines.push(`### ${status} eval-gate \`${summary.mode}\` / \`${summary.suite}\` (sha ${summary.gitSha})`);
  lines.push('');
  lines.push(
    `**${String(summary.totals.passed)}/${String(summary.totals.tasks)} passed** · ${String(summary.totals.failed)} failed · ${String(summary.totals.skipped)} skipped · regressed=${String(regressed)} · cost $${summary.totals.totalCostUsd.toFixed(4)} · ${String(Math.round(summary.totals.walltimeMs / 1000))}s wallclock`,
  );
  lines.push('');
  lines.push('| task | det | judge | dur | cost | failure_modes |');
  lines.push('|---|---|---|---|---|---|');
  for (const t of summary.tasks) {
    const det = t.skipped ? `↪ ${t.skipReason ?? 'skipped'}` : t.deterministic.pass ? '✓' : '✗';
    const judge = t.judge !== null ? `${String(t.judge.score)}/100 ${t.judge.pass ? '✓' : '✗'}` : '—';
    const failures =
      t.judge !== null && t.judge.failureModes.length > 0
        ? t.judge.failureModes.join(', ')
        : !t.deterministic.pass && !t.skipped
          ? truncateInline(t.deterministic.notes)
          : '';
    lines.push(
      `| \`${t.taskId}\` | ${det} | ${judge} | ${String(Math.round(t.durationMs / 1000))}s | $${t.costUsd.toFixed(4)} | ${failures} |`,
    );
  }
  lines.push('');
  if (summary.totals.failed > 0 || regressed > 0) {
    lines.push(
      `Failure artifacts uploaded as **eval-${summary.mode}-${summary.gitSha}** workflow artifact. Download to inspect transcript / events / tool calls per task.`,
    );
  }
  return lines.join('\n') + '\n';
}

function truncateInline(s: string): string {
  const cleaned = s.replace(/\n+/g, ' ').trim();
  return cleaned.length > 80 ? `${cleaned.slice(0, 77)}…` : cleaned;
}

main().catch((e) => {
  console.error('eval runner crashed:', e);
  process.exit(2);
});
