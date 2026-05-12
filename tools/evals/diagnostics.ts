import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import type { RunSummary, TaskResult } from './types.js';

export interface FailureDiagnosis {
  readonly taskId: string;
  readonly category:
    | 'product_bug'
    | 'judge_alignment_issue'
    | 'task_definition_issue'
    | 'infra_flake'
    | 'runner_bug';
  readonly summary: string;
  readonly evidence: readonly string[];
  readonly rerunCommand: string;
  readonly artifactDir: string | null;
}

export interface RunDiagnosis {
  readonly runPath: string;
  readonly diagnosisPath: string;
  readonly failed: readonly FailureDiagnosis[];
  readonly passedTaskIds: readonly string[];
  readonly skippedTaskIds: readonly string[];
}

const RUN_SUMMARY_SCHEMA = z.object({
  runId: z.string(),
  mode: z.union([z.literal('fast'), z.literal('full')]),
  suite: z.union([z.literal('fixture'), z.literal('real'), z.literal('all')]),
  tasks: z.array(
    z.object({
      taskId: z.string(),
      deterministic: z.object({
        pass: z.boolean(),
        score: z.number(),
        notes: z.string(),
      }),
      judge: z
        .object({
          score: z.number(),
          pass: z.boolean(),
          reasoning: z.string(),
          failureModes: z.array(z.string()),
          costUsd: z.number(),
          consensus: z.union([
            z.literal('unanimous'),
            z.literal('majority'),
            z.literal('split'),
            z.literal('all_failed'),
          ]),
          judges: z.array(
            z.object({
              judgeId: z.string(),
              modelProvider: z.string(),
              modelId: z.string(),
              available: z.boolean(),
              score: z.number(),
              pass: z.boolean(),
              reasoning: z.string(),
              failureModes: z.array(z.string()),
              costUsd: z.number(),
            }),
          ),
        })
        .nullable(),
      durationMs: z.number(),
      iterationsUsed: z.number(),
      tokensIn: z.number(),
      tokensOut: z.number(),
      costUsd: z.number(),
      endReason: z.string().nullable(),
      skipped: z.boolean(),
      skipReason: z.string().nullable(),
      attemptsUsed: z.number().optional().default(1),
      retryReasons: z.array(z.string()).optional().default([]),
      artifactDir: z.string().nullable(),
    }),
  ),
});

const SCORE_ARTIFACT_SCHEMA = z.object({
  deterministic: z.object({
    pass: z.boolean(),
    score: z.number(),
    notes: z.string(),
  }),
  scorerStdout: z.string(),
  judge: z
    .object({
      score: z.number(),
      pass: z.boolean(),
      reasoning: z.string(),
      failureModes: z.array(z.string()),
      costUsd: z.number(),
      consensus: z.union([
        z.literal('unanimous'),
        z.literal('majority'),
        z.literal('split'),
        z.literal('all_failed'),
      ]),
      judges: z.array(
        z.object({
          judgeId: z.string(),
          modelProvider: z.string(),
          modelId: z.string(),
          available: z.boolean(),
          score: z.number(),
          pass: z.boolean(),
          reasoning: z.string(),
          failureModes: z.array(z.string()),
          costUsd: z.number(),
        }),
      ),
    })
    .nullable(),
});

export function loadRunSummary(runPath: string): RunSummary {
  return RUN_SUMMARY_SCHEMA.parse(JSON.parse(readFileSync(runPath, 'utf8')));
}

export function findLatestRunFile(runsDir: string): string {
  const entries = readdirSync(runsDir)
    .filter((entry) => entry.endsWith('.json') && entry !== '_comment.md')
    .filter((entry) => !entry.endsWith('.diagnosis.json'))
    .sort();
  const latest = entries.at(-1);
  if (latest === undefined) {
    throw new Error(`no run summaries found under ${runsDir}`);
  }
  return join(runsDir, latest);
}

export function writeDiagnosis(runPath: string, summary: RunSummary): RunDiagnosis {
  const diagnosisPath = runPath.replace(/\.json$/, '.diagnosis.md');
  const diagnosis: RunDiagnosis = {
    runPath,
    diagnosisPath,
    failed: summary.tasks
      .filter((task) => !task.skipped && !taskPasses(task))
      .map((task) => diagnoseTask(summary, task)),
    passedTaskIds: summary.tasks.filter(taskPasses).map((task) => task.taskId),
    skippedTaskIds: summary.tasks.filter((task) => task.skipped).map((task) => task.taskId),
  };
  writeFileSync(diagnosisPath, renderDiagnosisMarkdown(summary, diagnosis), 'utf8');
  return diagnosis;
}

function diagnoseTask(summary: RunSummary, task: TaskResult): FailureDiagnosis {
  const scoreArtifact = loadScoreArtifact(task.artifactDir);
  const deterministicNotes = task.deterministic.notes.toLowerCase();
  const endReason = (task.endReason ?? '').toLowerCase();
  const scorerStdout = scoreArtifact?.scorerStdout ?? '';
  const scorerStdoutLc = scorerStdout.toLowerCase();
  const judge = task.judge;
  const judgeReasoning = judge?.reasoning.toLowerCase() ?? '';
  const individualJudgeReasoning = judge?.judges.map((member) => member.reasoning.toLowerCase()).join(' ') ?? '';

  if (endReason.includes('runner_crashed') || deterministicNotes.includes('task crashed:')) {
    return buildDiagnosis(summary, task, 'runner_bug', 'The eval runner crashed before the task completed.', [
      task.deterministic.notes,
      task.endReason ?? '(no end reason)',
    ]);
  }

  if (task.deterministic.pass && judge !== null && !judge.pass) {
    return buildDiagnosis(
      summary,
      task,
      'judge_alignment_issue',
      'Deterministic checks passed, but the judge panel rejected or disagreed with the output.',
      [`judge consensus=${judge.consensus} score=${String(judge.score)} pass=${String(judge.pass)}`, judge.reasoning.slice(0, 600)],
    );
  }

  if (
    containsAny(deterministicNotes + endReason + scorerStdoutLc + judgeReasoning + individualJudgeReasoning, [
      'headers timeout',
      'resource_exhausted',
      'rate limit',
      'enotfound',
      'econnreset',
      'dns',
      'quota',
      'service unavailable',
      'cannot connect to api',
      'no output generated',
      'aiplatform.googleapis.com',
    ])
  ) {
    return buildDiagnosis(
      summary,
      task,
      'infra_flake',
      'The failure looks like provider or sandbox infrastructure flake, not product behavior.',
      [task.deterministic.notes, task.endReason ?? '(no end reason)', scorerStdout.trim().slice(0, 400)],
    );
  }

  if (
    containsAny(deterministicNotes + scorerStdoutLc, [
      'score upload failed',
      'scorer error',
      'judge_parse_failed',
      'invalid',
      'expected',
      'missing heading',
    ])
  ) {
    return buildDiagnosis(
      summary,
      task,
      'task_definition_issue',
      'The task prompt, scorer, or rubric likely disagrees with valid agent behavior.',
      [task.deterministic.notes, scorerStdout.trim().slice(0, 600)],
    );
  }

  if (
    endReason.includes('budget_exhausted') ||
    endReason.includes('timeout') ||
    containsAny(deterministicNotes + scorerStdoutLc, ['missing file', 'not written', 'artifact', 'run ended before scoring'])
  ) {
    return buildDiagnosis(
      summary,
      task,
      'product_bug',
      'The agent or harness did not complete the required behavior within the task budget.',
      [task.deterministic.notes, task.endReason ?? '(no end reason)', scorerStdout.trim().slice(0, 600)],
    );
  }

  return buildDiagnosis(summary, task, 'product_bug', 'The task failed in a way that still looks like a real product regression.', [
    task.deterministic.notes,
    task.endReason ?? '(no end reason)',
    judge?.reasoning.slice(0, 400) ?? '(no judge reasoning)',
  ]);
}

function buildDiagnosis(
  summary: RunSummary,
  task: TaskResult,
  category: FailureDiagnosis['category'],
  summaryLine: string,
  evidence: readonly string[],
): FailureDiagnosis {
  return {
    taskId: task.taskId,
    category,
    summary: summaryLine,
    evidence: evidence.filter((line) => line.trim().length > 0),
    rerunCommand: `pnpm eval:run --${summary.mode} --suite ${summary.suite} --task ${task.taskId}`,
    artifactDir: task.artifactDir,
  };
}

function taskPasses(task: TaskResult): boolean {
  return task.deterministic.pass && (task.judge === null || task.judge.pass);
}

function containsAny(haystack: string, needles: readonly string[]): boolean {
  return needles.some((needle) => haystack.includes(needle));
}

function loadScoreArtifact(artifactDir: string | null): z.infer<typeof SCORE_ARTIFACT_SCHEMA> | null {
  if (artifactDir === null) return null;
  const scorePath = join(resolve(artifactDir), 'score.json');
  if (!existsSync(scorePath)) return null;
  return SCORE_ARTIFACT_SCHEMA.parse(JSON.parse(readFileSync(scorePath, 'utf8')));
}

function renderDiagnosisMarkdown(summary: RunSummary, diagnosis: RunDiagnosis): string {
  const lines: string[] = [];
  lines.push(`# Eval diagnosis: ${summary.runId}`);
  lines.push('');
  lines.push(`- mode: \`${summary.mode}\``);
  lines.push(`- suite: \`${summary.suite}\``);
  lines.push(`- passed: ${String(diagnosis.passedTaskIds.length)}`);
  lines.push(`- failed: ${String(diagnosis.failed.length)}`);
  lines.push(`- skipped: ${String(diagnosis.skippedTaskIds.length)}`);
  lines.push('');
  if (diagnosis.failed.length === 0) {
    lines.push('No failed tasks. Nothing to diagnose.');
    return lines.join('\n') + '\n';
  }
  lines.push('## Failures');
  lines.push('');
  for (const failure of diagnosis.failed) {
    lines.push(`### ${failure.taskId}`);
    lines.push(`- category: \`${failure.category}\``);
    lines.push(`- summary: ${failure.summary}`);
    lines.push(`- rerun: \`${failure.rerunCommand}\``);
    if (failure.artifactDir !== null) {
      lines.push(`- artifacts: \`${failure.artifactDir}\``);
    }
    for (const line of failure.evidence) {
      lines.push(`- evidence: ${line.replace(/\s+/g, ' ').trim()}`);
    }
    lines.push('');
  }
  lines.push('## Loop');
  lines.push('');
  lines.push('1. Fix the smallest real root cause in the highest-signal failure.');
  lines.push('2. Rerun only that task first.');
  lines.push('3. If the rerun passes, rerun the full suite.');
  return lines.join('\n') + '\n';
}
