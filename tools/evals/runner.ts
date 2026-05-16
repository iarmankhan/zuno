import { join } from 'node:path';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { AgentLoop } from '@zuno-ai/agent-loop';
import { runToTerminal } from '@zuno-ai/agent-loop';
import type { Sandbox } from '@zuno-ai/sandbox/interface';
import type { Storage, Session } from '@zuno-ai/storage/interface';
import type { SessionId } from '@zuno-ai/shared';
import { eventSequence as brandEventSeq } from '@zuno-ai/shared';
import { writeArtifacts } from './artifacts.js';
import { invokeJudge } from './judges.js';
import { parseScorerOutput } from './scoring.js';
import type {
  DeterministicScore,
  JudgeScore,
  RunnerConfig,
  TaskDef,
  TaskResult,
} from './types.js';
import type { BootedJudgeModel } from './infra.js';

export interface RunTaskInput {
  readonly task: TaskDef;
  readonly config: RunnerConfig;
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly model: LanguageModelV3;
  readonly judgeModels: readonly BootedJudgeModel[];
  readonly tokenAdapter: ReturnType<
    typeof import('../../apps/api-gateway/src/token-adapter-factory.js').createTokenAdapter
  >;
  readonly skillsRoot: string;
  readonly runId: string;
  readonly resultsRoot: string;
}

export async function runTask(input: RunTaskInput): Promise<TaskResult> {
  const start = Date.now();
  const { task, config, storage, sandbox, model, tokenAdapter, skillsRoot } = input;

  const { createBuiltinMemory } = await import('@zuno-ai/memory');
  const { createFsSkillRepository } = await import('@zuno-ai/skills');
  const { createAgentLoop } = await import('@zuno-ai/agent-loop');
  const { DEV_ORG_ID, DEV_USER_ID } = await import('@zuno-ai/auth');

  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: join(skillsRoot, 'skills'),
    userSkillsRoot: join(skillsRoot, 'user-skills'),
    repoSkillsRoot: join(skillsRoot, '.zuno/skills'),
  });
  const agentLoop = createAgentLoop({
    storage,
    sandbox,
    executionSandbox: sandbox,
    workspaceController: sandbox,
    memory,
    skills,
    model,
    tokenAdapter,
  });

  const sessionR = await storage.createSession({
    orgId: DEV_ORG_ID,
    actor: { kind: 'user', userId: DEV_USER_ID },
    iterationBudget: task.iterationBudgetOverride ?? config.perTaskIterationBudget,
  });
  if (!sessionR.isOk()) {
    return errResult(input, start, 0, 0, 0, `createSession: ${JSON.stringify(sessionR.error)}`);
  }
  const session: Session = sessionR.value;
  const sid: SessionId = session.id;

  const workspaceR = await sandbox.provisionWorkspace({});
  if (!workspaceR.isOk()) {
    return errResult(input, start, 0, 0, 0, `provisionWorkspace: ${JSON.stringify(workspaceR.error)}`);
  }
  const upsertR = await storage.upsertWorkspace({
    orgId: DEV_ORG_ID,
    sandboxKind: process.env['SANDBOX_KIND'] ?? 'local-docker',
    sandboxRef: workspaceR.value.sandboxRef,
    baseSnapshot: workspaceR.value.baseSnapshot,
    status: 'ready',
  });
  if (!upsertR.isOk()) {
    return errResult(input, start, 0, 0, 0, `upsertWorkspace: ${JSON.stringify(upsertR.error)}`);
  }
  const wcR = await sandbox.createWorkingCopy({
    workspaceId: upsertR.value.id,
    sessionId: sid,
    fromSnapshot: workspaceR.value.baseSnapshot,
    branchName: `eval/${task.id}`,
    env: {},
  });
  if (!wcR.isOk()) {
    return errResult(input, start, 0, 0, 0, `createWorkingCopy: ${JSON.stringify(wcR.error)}`);
  }
  const wcId = wcR.value.workingCopyId;
  const wcRowR = await storage.createWorkingCopy({
    id: wcR.value.workingCopyId,
    workspaceId: upsertR.value.id,
    sessionId: sid,
    sandboxRef: wcR.value.sandboxRef,
    branchName: `eval/${task.id}`,
  });
  if (!wcRowR.isOk()) {
    return errResult(input, start, 0, 0, 0, `storage.createWorkingCopy: ${JSON.stringify(wcRowR.error)}`);
  }
  await storage.setSessionWorkspace(sid, upsertR.value.id, wcR.value.workingCopyId);

  let scorerStdout = '';
  try {
    for (const f of task.fixtureFiles) {
      const w = await sandbox.writeFile(wcId, { path: f.path, content: f.content });
      if (!w.isOk()) {
        return errResult(input, start, 0, 0, 0, `writeFile ${f.path}: ${JSON.stringify(w.error)}`);
      }
    }

    const setupErr = await runSetup(sandbox, wcId, task.setupScript);
    if (setupErr !== null) return errResult(input, start, 0, 0, 0, setupErr);

    const turnTimeoutAt = start + (task.timeoutMsOverride ?? config.perTaskTimeoutMs);

    // Initial prompt — append + drive turns until terminal.
    const seedR = await storage.appendMessage({
      sessionId: sid,
      role: 'user',
      parts: [{ type: 'text', text: task.prompt }],
    });
    if (!seedR.isOk()) {
      return errResult(input, start, 0, 0, 0, `appendMessage: ${JSON.stringify(seedR.error)}`);
    }
    await storage.updateSessionState(sid, { kind: 'running' });
    let endReason = await driveUntilTerminal(agentLoop, storage, sid, turnTimeoutAt);

    // Each extra turn: append, set running, drive to terminal, then loop.
    for (const turn of task.extraTurns) {
      if (endReason !== 'completed') break;
      const append = await storage.appendMessage({
        sessionId: sid,
        role: 'user',
        parts: [{ type: 'text', text: turn.text }],
      });
      if (!append.isOk()) {
        endReason = `appendMessage on extra turn: ${JSON.stringify(append.error)}`;
        break;
      }
      await storage.updateSessionState(sid, { kind: 'running' });
      endReason = await driveUntilTerminal(agentLoop, storage, sid, turnTimeoutAt);
    }

    // Sum tokens from cost_update events across all turns.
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

    const scored =
      endReason === 'completed'
        ? await scoreCompletedRun(storage, sandbox, wcId, sid, task.scoreScript)
        : {
            score: {
              pass: false,
              score: 0,
              notes: `run ended before scoring: ${endReason}`,
            },
            stdout: '',
          };
    scorerStdout = scored.stdout;

    let iterationsUsed = 0;
    const finalSession = await storage.getSession(sid);
    if (finalSession.isOk()) iterationsUsed = finalSession.value.iterationsUsed;

    let judge: JudgeScore | null = null;
    if (config.mode.kind === 'full' && task.judgePrompt !== null) {
      judge = await invokeJudge({
        task,
        sessionId: sid,
        storage,
        judges: input.judgeModels,
      });
    }

    const artifactDir =
      !scored.score.pass || (judge !== null && !judge.pass)
        ? await writeArtifacts(input.resultsRoot, {
            runId: input.runId,
            taskId: task.id,
            sessionId: sid,
            prompt: task.prompt,
            extraTurnTexts: task.extraTurns.map((t) => t.text),
            storage,
            deterministic: scored.score,
            judge,
            scorerStdout,
          })
        : null;

    return {
      taskId: task.id,
      deterministic: scored.score,
      judge,
      durationMs: Date.now() - start,
      iterationsUsed,
      tokensIn,
      tokensOut,
      costUsd,
      endReason,
      skipped: false,
      skipReason: null,
      attemptsUsed: 1,
      retryReasons: [],
      artifactDir,
    };
  } finally {
    await sandbox.destroyWorkingCopy(wcId).catch(() => undefined);
  }
}

async function scoreCompletedRun(
  storage: Storage,
  sandbox: Sandbox,
  wcId: import('@zuno-ai/shared').WorkingCopyId,
  sid: SessionId,
  scoreScript: string,
): Promise<ScoredOutcome> {
  // Upload events + transcript + tool-calls into the sandbox so score.sh
  // can inspect them under /workspace/.zuno-eval/. (Same data shape as
  // the artifacts dir.)
  await uploadInspectionArtifacts(storage, sandbox, wcId, sid);
  return runScorer(sandbox, wcId, scoreScript);
}

async function runSetup(
  sandbox: Sandbox,
  wcId: import('@zuno-ai/shared').WorkingCopyId,
  script: string,
): Promise<string | null> {
  const w = await sandbox.writeFile(wcId, {
    path: '.zuno-eval-setup.sh',
    content: script,
  });
  if (!w.isOk()) return `writeFile setup.sh: ${JSON.stringify(w.error)}`;
  const ac = new AbortController();
  const exec = await sandbox.exec(
    wcId,
    {
      command: 'bash .zuno-eval-setup.sh && rm -f .zuno-eval-setup.sh',
      timeoutMs: 60_000,
    },
    ac.signal,
  );
  if (!exec.isOk()) return `setup.sh: ${JSON.stringify(exec.error)}`;
  if (exec.value.exitCode !== 0) {
    return `setup.sh exit ${String(exec.value.exitCode)}: ${exec.value.stderr.slice(0, 200)}`;
  }
  return null;
}

interface ScoredOutcome {
  readonly score: DeterministicScore;
  readonly stdout: string;
}

async function runScorer(
  sandbox: Sandbox,
  wcId: import('@zuno-ai/shared').WorkingCopyId,
  script: string,
): Promise<ScoredOutcome> {
  const w = await sandbox.writeFile(wcId, {
    path: '.zuno-eval-score.sh',
    content: script,
  });
  if (!w.isOk()) {
    return {
      score: { pass: false, score: 0, notes: `score upload failed: ${JSON.stringify(w.error)}` },
      stdout: '',
    };
  }
  const ac = new AbortController();
  const exec = await sandbox.exec(
    wcId,
    { command: 'bash .zuno-eval-score.sh', timeoutMs: 120_000 },
    ac.signal,
  );
  if (!exec.isOk()) {
    return {
      score: { pass: false, score: 0, notes: `scorer error: ${JSON.stringify(exec.error)}` },
      stdout: '',
    };
  }
  return {
    score: parseScorerOutput(exec.value.stdout),
    stdout: exec.value.stdout,
  };
}

/**
 * Mirror the runtime session state into the working copy so deterministic
 * scorers that need to assert on events / transcripts / tool calls can
 * read them off disk.
 *
 * Files written to /workspace/.zuno-eval/:
 *   - events.json
 *   - transcript.json
 *   - tool-calls.json
 *
 * The same data also lands in the artifacts dir for the maintainer's
 * offline replay (see writeArtifacts).
 */
async function uploadInspectionArtifacts(
  storage: Storage,
  sandbox: Sandbox,
  wcId: import('@zuno-ai/shared').WorkingCopyId,
  sid: SessionId,
): Promise<void> {
  const messagesR = await storage.getMessages(sid);
  const messages = messagesR.isOk() ? messagesR.value : [];
  const eventsR = await storage.getEvents(sid, brandEventSeq(0));
  const events = eventsR.isOk() ? eventsR.value : [];
  const toolCalls: Array<{
    toolName: string;
    toolCallId: string;
    state: string;
    input: unknown;
    output?: unknown;
    errorText?: string;
  }> = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'dynamic-tool') continue;
      if (p.state === 'output-available') {
        toolCalls.push({
          toolName: p.toolName,
          toolCallId: p.toolCallId,
          state: p.state,
          input: p.input,
          output: p.output,
        });
      } else if (p.state === 'output-error') {
        toolCalls.push({
          toolName: p.toolName,
          toolCallId: p.toolCallId,
          state: p.state,
          input: p.input,
          errorText: p.errorText,
        });
      } else {
        toolCalls.push({
          toolName: p.toolName,
          toolCallId: p.toolCallId,
          state: p.state,
          input: p.input,
        });
      }
    }
  }
  await sandbox.writeFile(wcId, {
    path: '.zuno-eval/events.json',
    content: JSON.stringify(events, null, 2),
  });
  await sandbox.writeFile(wcId, {
    path: '.zuno-eval/transcript.json',
    content: JSON.stringify(messages, null, 2),
  });
  await sandbox.writeFile(wcId, {
    path: '.zuno-eval/tool-calls.json',
    content: JSON.stringify(toolCalls, null, 2),
  });
}

async function driveUntilTerminal(
  agentLoop: AgentLoop,
  storage: Storage,
  sid: SessionId,
  turnTimeoutAt: number,
): Promise<string> {
  let r;
  try {
    r = await runToTerminal(agentLoop, sid, { deadlineAtMs: turnTimeoutAt });
  } catch (e) {
    return `runTurn threw: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`;
  }
  if (!r.isOk()) {
    if (r.error.kind === 'deadline_exceeded') {
      await storage.updateSessionState(sid, { kind: 'failed', reason: 'eval_task_timeout' });
      return 'eval_task_timeout';
    }
    return `runTurn err: ${JSON.stringify(r.error)}`;
  }
  const outcome = r.value.outcome;
  if (outcome.kind === 'done') return 'completed';
  if (outcome.kind === 'failed') return outcome.reason;
  return `unsupported_outcome:${outcome.kind}`;
}

function errResult(
  input: RunTaskInput,
  start: number,
  iterationsUsed: number,
  tokensIn: number,
  tokensOut: number,
  reason: string,
): TaskResult {
  return {
    taskId: input.task.id,
    deterministic: { pass: false, score: 0, notes: reason },
    judge: null,
    durationMs: Date.now() - start,
    iterationsUsed,
    tokensIn,
    tokensOut,
    costUsd: 0,
    endReason: reason,
    skipped: false,
    skipReason: null,
    attemptsUsed: 1,
    retryReasons: [],
    artifactDir: null,
  };
}
