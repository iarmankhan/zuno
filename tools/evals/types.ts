/**
 * Shared types for the eval runner. Kept narrow on purpose — every value
 * that crosses a module boundary inside `tools/evals/` flows through one
 * of these so the runner stays auditable.
 */

export type ModelProvider = 'anthropic' | 'anthropic-vertex' | 'gemini-vertex' | 'openai';
export type EvalSuite = 'fixture' | 'real' | 'all';

export interface JudgeModelConfig {
  readonly id: string;
  readonly provider: ModelProvider;
  readonly modelId: string;
  readonly apiKey: string | undefined;
  readonly costPerMTokensIn: number;
  readonly costPerMTokensOut: number;
}

export interface RunnerMode {
  /**
   * `fast` is the local-gate default: deterministic-scorer-only, hard caps
   * on cost ($1) and wall-clock (5 min). Catches every regression in the
   * #54 catalog without paying for judges every push.
   *
   * `full` runs the LLM-judge tier on top, with the per-task `judge.md`
   * deciding whether a task is judge-scored. Run before pushing changes to
   * the loop / system prompt / tool registry / skill corpus.
   */
  readonly kind: 'fast' | 'full';
}

export interface RunnerConfig {
  readonly mode: RunnerMode;
  readonly suite: EvalSuite;
  readonly modelProvider: ModelProvider;
  readonly modelId: string;
  readonly modelApiKey: string | undefined;
  readonly judgePanel: readonly JudgeModelConfig[];
  /** Hard $-cap that aborts the run when crossed at a task boundary. */
  readonly costCapUsd: number;
  /** Hard wall-clock cap (ms) that aborts at a task boundary. */
  readonly walltimeCapMs: number;
  readonly perTaskIterationBudget: number;
  readonly perTaskTimeoutMs: number;
  /** Retry transient infra/model failures at the task boundary this many extra times. */
  readonly transientTaskRetryCount: number;
  /** Backoff between transient task retries. */
  readonly transientTaskRetryDelayMs: number;
  /** Per-million-tokens cost for the agent model (input). */
  readonly costPerMTokensIn: number;
  /** Per-million-tokens cost for the agent model (output). */
  readonly costPerMTokensOut: number;
  /** Per-million-tokens cost for the judge model (input). */
  readonly judgeCostPerMTokensIn: number;
  /** Per-million-tokens cost for the judge model (output). */
  readonly judgeCostPerMTokensOut: number;
  /** When set, only this task id runs. */
  readonly onlyTaskId: string | null;
  /** When set, runner overwrites the on-disk baseline after a successful run. */
  readonly recordBaseline: boolean;
  /** When set, fail the run if any task regresses vs this git ref's recorded baseline. */
  readonly againstRef: string | null;
}

/**
 * One conversational turn in a multi-turn task. The runner sends `text` as a
 * user message, then drives the loop until terminal before sending the next.
 * `expect` is opaque to the runner — task `score.sh` is welcome to read it
 * via `turns.json` if it wants per-turn assertions.
 */
export interface ScriptedTurn {
  readonly text: string;
  readonly expect?: string;
}

export interface TaskDef {
  readonly id: string;
  readonly dir: string;
  readonly suite: Exclude<EvalSuite, 'all'>;
  readonly requiresNetwork: boolean;
  readonly allowedSandboxKinds: readonly string[] | null;
  readonly iterationBudgetOverride: number | null;
  readonly timeoutMsOverride: number | null;
  readonly prompt: string;
  /** Files copied into /workspace before setup.sh runs. */
  readonly fixtureFiles: ReadonlyArray<{ readonly path: string; readonly content: string }>;
  readonly setupScript: string;
  readonly scoreScript: string;
  /** When the task ships a `turns.json`, the runner sends each turn after the prompt. */
  readonly extraTurns: readonly ScriptedTurn[];
  /** When the task ships a `judge.md`, the runner invokes the judge in `full` mode. */
  readonly judgePrompt: string | null;
}

export interface DeterministicScore {
  readonly pass: boolean;
  readonly score: number;
  readonly notes: string;
}

export interface JudgeScore {
  readonly score: number;
  readonly pass: boolean;
  readonly reasoning: string;
  readonly failureModes: readonly string[];
  readonly costUsd: number;
  readonly consensus: 'unanimous' | 'majority' | 'split' | 'all_failed';
  readonly judges: readonly {
    readonly judgeId: string;
    readonly modelProvider: ModelProvider;
    readonly modelId: string;
    readonly available: boolean;
    readonly score: number;
    readonly pass: boolean;
    readonly reasoning: string;
    readonly failureModes: readonly string[];
    readonly costUsd: number;
  }[];
}

export interface TaskResult {
  readonly taskId: string;
  readonly deterministic: DeterministicScore;
  readonly judge: JudgeScore | null;
  readonly durationMs: number;
  readonly iterationsUsed: number;
  readonly tokensIn: number;
  readonly tokensOut: number;
  /** Agent model cost only. Judge cost is rolled into `judge.costUsd`. */
  readonly costUsd: number;
  readonly endReason: string | null;
  readonly skipped: boolean;
  readonly skipReason: string | null;
  readonly attemptsUsed: number;
  readonly retryReasons: readonly string[];
  /** When non-null, points at evals/results/<runId>/<taskId>/. */
  readonly artifactDir: string | null;
}

export interface RunSummary {
  readonly runId: string;
  readonly gitSha: string;
  readonly gitBranch: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly mode: RunnerMode['kind'];
  readonly suite: EvalSuite;
  readonly modelProvider: ModelProvider;
  readonly modelId: string;
  readonly costCapUsd: number;
  readonly capExceeded: boolean;
  readonly totals: {
    readonly tasks: number;
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
    readonly totalCostUsd: number;
    readonly walltimeMs: number;
  };
  readonly tasks: readonly TaskResult[];
}
