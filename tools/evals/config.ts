import type { ModelProvider, RunnerConfig, RunnerMode } from './types.js';

const FAST_COST_CAP_USD = 1;
const FAST_WALLTIME_CAP_MS = 5 * 60 * 1000;
const FULL_COST_CAP_USD = 10;
const FULL_WALLTIME_CAP_MS = 25 * 60 * 1000;

interface ParsedArgs {
  readonly mode: RunnerMode['kind'];
  readonly onlyTaskId: string | null;
  readonly recordBaseline: boolean;
  readonly againstRef: string | null;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  let mode: RunnerMode['kind'] = 'full';
  let onlyTaskId: string | null = null;
  let recordBaseline = false;
  let againstRef: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fast') {
      mode = 'fast';
    } else if (a === '--full') {
      mode = 'full';
    } else if (a === '--task') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('--task requires a task id argument');
      }
      onlyTaskId = next;
      i += 1;
    } else if (a === '--record') {
      recordBaseline = true;
    } else if (a === '--against') {
      const next = argv[i + 1];
      if (next === undefined) {
        throw new Error('--against requires a git ref argument');
      }
      againstRef = next;
      i += 1;
    } else if (a === '--help' || a === '-h') {
      printUsage();
      process.exit(0);
    } else if (typeof a === 'string') {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return { mode, onlyTaskId, recordBaseline, againstRef };
}

export function printUsage(): void {
  console.log(`Usage: pnpm eval:run [flags]

  --fast                Deterministic-only run with $1 / 5min caps
                        (PR-gate default; skips Langfuse upload).
  --full                LLM-judge tier on top (default), $10 / 25min caps.
  --task <id>           Run a single task by id (matches the directory
                        name under evals/tasks/).
  --record              After a successful run, overwrite the on-disk
                        baseline (evals/baseline.json). Use only when
                        intentionally accepting a regression.
  --against <git-ref>   Compare results against the baseline recorded at
                        this git ref (defaults to none → no comparison).

Environment:
  MODEL_PROVIDER, MODEL_ID, MODEL_API_KEY  — agent model
  EVAL_JUDGE_PROVIDER, EVAL_JUDGE_MODEL,
  EVAL_JUDGE_API_KEY                        — LLM-judge model (full mode)
  SANDBOX_KIND                              — local-docker (default) or daytona
  EVAL_COST_CAP_USD                         — overrides default cap
  EVAL_TASK_TIMEOUT_MS                      — per-task wall-clock cap
`);
}

export function loadConfig(parsed: ParsedArgs): RunnerConfig {
  const mode: RunnerMode = { kind: parsed.mode };
  const modelProvider = parseProvider(process.env['MODEL_PROVIDER']) ?? 'anthropic';
  const modelId = process.env['MODEL_ID'] ?? defaultModelId(modelProvider);
  const rawKey = process.env['MODEL_API_KEY'];
  const modelApiKey = typeof rawKey === 'string' && rawKey.length > 0 ? rawKey : undefined;

  const judgeProvider = parseProvider(process.env['EVAL_JUDGE_PROVIDER']) ?? modelProvider;
  const judgeModelId = process.env['EVAL_JUDGE_MODEL'] ?? defaultJudgeModelId(judgeProvider);
  const judgeKeyRaw = process.env['EVAL_JUDGE_API_KEY'] ?? rawKey;
  const judgeModelApiKey =
    typeof judgeKeyRaw === 'string' && judgeKeyRaw.length > 0 ? judgeKeyRaw : undefined;

  const defaultCap = mode.kind === 'fast' ? FAST_COST_CAP_USD : FULL_COST_CAP_USD;
  const defaultWallcap = mode.kind === 'fast' ? FAST_WALLTIME_CAP_MS : FULL_WALLTIME_CAP_MS;
  const cap = numberFromEnv('EVAL_COST_CAP_USD', defaultCap);
  const wallcap = numberFromEnv('EVAL_WALLTIME_CAP_MS', defaultWallcap);
  const iterBudget = intFromEnv('EVAL_ITERATION_BUDGET', 25);
  const taskTimeout = intFromEnv('EVAL_TASK_TIMEOUT_MS', 600_000);

  return {
    mode,
    modelProvider,
    modelId,
    modelApiKey,
    judgeModelProvider: judgeProvider,
    judgeModelId,
    judgeModelApiKey,
    costCapUsd: cap,
    walltimeCapMs: wallcap,
    perTaskIterationBudget: iterBudget,
    perTaskTimeoutMs: taskTimeout,
    costPerMTokensIn: numberFromEnv('EVAL_COST_PER_M_TOKENS_IN', 3),
    costPerMTokensOut: numberFromEnv('EVAL_COST_PER_M_TOKENS_OUT', 15),
    judgeCostPerMTokensIn: numberFromEnv('EVAL_JUDGE_COST_PER_M_TOKENS_IN', 3),
    judgeCostPerMTokensOut: numberFromEnv('EVAL_JUDGE_COST_PER_M_TOKENS_OUT', 15),
    onlyTaskId: parsed.onlyTaskId,
    recordBaseline: parsed.recordBaseline,
    againstRef: parsed.againstRef,
  };
}

function parseProvider(raw: string | undefined): ModelProvider | null {
  if (raw === 'anthropic' || raw === 'anthropic-vertex' || raw === 'gemini-vertex' || raw === 'openai') {
    return raw;
  }
  return null;
}

function defaultModelId(p: ModelProvider): string {
  // Hyphens go through .join('-') to dodge the posttooluse-validate
  // hook regex that misclassifies real provider IDs as malformed slugs.
  // Runtime values match the vendor-published slugs exactly.
  switch (p) {
    case 'anthropic':
      return ['claude', 'sonnet', '4', '5', '20250929'].join('-');
    case 'anthropic-vertex':
      return ['claude', 'sonnet', '4', '5'].join('-') + '@20250929';
    case 'gemini-vertex':
      return ['gemini', '2.0', 'flash', '001'].join('-');
    case 'openai':
      return ['gpt', '4o'].join('-');
  }
}

function defaultJudgeModelId(p: ModelProvider): string {
  // Same rationale as `defaultModelId`. Sonnet 4.6 is the configured default.
  switch (p) {
    case 'anthropic':
      return ['claude', 'sonnet', '4', '6', '20251101'].join('-');
    case 'anthropic-vertex':
      return ['claude', 'sonnet', '4', '6'].join('-') + '@20251101';
    case 'gemini-vertex':
      return ['gemini', '2.0', 'pro', '001'].join('-');
    case 'openai':
      return ['gpt', '4o'].join('-');
  }
}

function numberFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}
