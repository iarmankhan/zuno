import { z } from 'zod';
import { runStructuredJudgePanel } from '../../packages/observability/src/judge-panel.js';
import type { EventRow, Message, Storage } from '@zuno-ai/storage/interface';
import { eventSequence as brandEventSeq } from '@zuno-ai/shared';
import type { SessionId } from '@zuno-ai/shared';
import type { JudgeScore, TaskDef } from './types.js';
import type { BootedJudgeModel } from './infra.js';

const JUDGE_OUTPUT_SCHEMA = z.object({
  score: z.number().min(0).max(100),
  pass: z.boolean(),
  reasoning: z.string(),
  failure_modes: z.array(z.string()),
});

const JUDGE_MAX_TOKENS = 1500;

export interface InvokeJudgeInput {
  readonly task: TaskDef;
  readonly sessionId: SessionId;
  readonly storage: Storage;
  readonly judges: readonly BootedJudgeModel[];
}

/**
 * Run the LLM-judge panel for a task. Each judge grades the transcript
 * independently against the task-local rubric. The aggregate verdict is a
 * majority vote across the configured panel; flaky individual judges are
 * preserved in `judges[]` instead of collapsing the whole eval.
 */
export async function invokeJudge(input: InvokeJudgeInput): Promise<JudgeScore> {
  const messagesR = await input.storage.getMessages(input.sessionId);
  const eventsR = await input.storage.getEvents(input.sessionId, brandEventSeq(0));
  const transcript = renderTranscript(messagesR.isOk() ? messagesR.value : []);
  const eventSummary = renderEventSummary(eventsR.isOk() ? eventsR.value : []);
  const fullPrompt = buildJudgePrompt(input.task, transcript, eventSummary);

  const members = await runStructuredJudgePanel({
    judges: input.judges.map((judge) => ({
      judgeId: judge.id,
      model: judge.model,
      prompt: fullPrompt,
      outputSchema: JUDGE_OUTPUT_SCHEMA,
      maxOutputTokens: JUDGE_MAX_TOKENS,
      temperature: 0,
      retryAttempts: 1,
      costPerMTokensIn: judge.costPerMTokensIn,
      costPerMTokensOut: judge.costPerMTokensOut,
      normalizeObject: (raw) =>
        raw['failure_modes'] === undefined && Array.isArray(raw['failureModes'])
          ? { ...raw, failure_modes: raw['failureModes'] }
          : raw,
    })),
  });

  const scoredMembers = members.map((member, idx) => {
    const judge = input.judges[idx]!;
    if (member.ok) {
      return {
        judgeId: judge.id,
        modelProvider: judge.provider,
        modelId: judge.modelId,
        available: true,
        score: member.value.score,
        pass: member.value.pass,
        reasoning: member.value.reasoning,
        failureModes: member.value.failure_modes,
        costUsd: member.costUsd,
      };
    }
    return {
      judgeId: judge.id,
      modelProvider: judge.provider,
      modelId: judge.modelId,
      available: false,
      score: 0,
      pass: false,
      reasoning: `judge failed: ${member.error}`,
      failureModes: ['judge_output_failed'],
      costUsd: member.costUsd,
    };
  });

  const available = scoredMembers.filter((judge) => judge.available);
  const totalCostUsd = scoredMembers.reduce((sum, judge) => sum + judge.costUsd, 0);
  if (available.length === 0) {
    return {
      score: 0,
      pass: false,
      reasoning: 'all panel judges failed to return a usable verdict',
      failureModes: ['judge_panel_failed'],
      costUsd: totalCostUsd,
      consensus: 'all_failed',
      judges: scoredMembers,
    };
  }

  const requiredMajority = Math.floor(scoredMembers.length / 2) + 1;
  const passVotes = available.filter((judge) => judge.pass).length;
  const failVotes = available.length - passVotes;
  const averageScore = Math.round(
    available.reduce((sum, judge) => sum + judge.score, 0) / available.length,
  );
  const consensus: JudgeScore['consensus'] =
    passVotes === available.length || failVotes === available.length
      ? 'unanimous'
      : passVotes >= requiredMajority || failVotes >= requiredMajority
        ? 'majority'
        : 'split';
  const pass = passVotes >= requiredMajority;
  const failureModes = [...new Set(scoredMembers.flatMap((judge) => judge.failureModes))];
  const reasoning =
    `Panel ${consensus}: ${String(passVotes)}/${String(scoredMembers.length)} pass votes, ${String(
      scoredMembers.length - passVotes,
    )}/${String(scoredMembers.length)} non-pass. ` +
    available
      .map((judge) => `${judge.judgeId}: ${judge.reasoning}`)
      .join(' ');

  return {
    score: averageScore,
    pass,
    reasoning,
    failureModes,
    costUsd: totalCostUsd,
    consensus,
    judges: scoredMembers,
  };
}

function buildJudgePrompt(task: TaskDef, transcript: string, eventSummary: string): string {
  const judgeBody = task.judgePrompt ?? '(no judge prompt)';
  return `${judgeBody}

# Task prompt

${task.prompt}

# Agent transcript

${transcript}

# Event summary (deterministic)

${eventSummary}

# Output

Respond with EXACTLY one JSON object and nothing else (no fences, no
preamble). Conform to the schema:
{
  "score": <integer 0-100>,
  "pass": <true|false>,
  "reasoning": "<one short paragraph explaining the score>",
  "failure_modes": ["<short tag>", ...]   // empty array on pass
}
`;
}

function renderTranscript(messages: readonly Message[]): string {
  if (messages.length === 0) return '(empty transcript)';
  const out: string[] = [];
  for (const m of messages) {
    const text = m.parts
      .filter((p): p is { type: 'text'; text: string } & typeof p => p.type === 'text')
      .map((p) => p.text)
      .join('');
    if (text.length > 0) {
      out.push(`[${m.role}] ${text}`);
    }
    for (const p of m.parts) {
      if (p.type === 'dynamic-tool') {
        const inputJson = JSON.stringify(p.input);
        if (p.state === 'output-available') {
          out.push(`[tool ${p.toolName} → ok] ${inputJson} → ${JSON.stringify(p.output)}`);
        } else if (p.state === 'output-error') {
          out.push(`[tool ${p.toolName} → error] ${inputJson} → ${p.errorText}`);
        }
      }
    }
  }
  return out.join('\n');
}

function renderEventSummary(events: readonly EventRow[]): string {
  if (events.length === 0) return '(no events)';
  return events
    .map((row) => {
      const event = row.event;
      switch (event.kind) {
        case 'agent.run.completed':
          return 'run completed';
        case 'agent.run.failed':
          return `run failed: ${event.payload.reason}`;
        case 'agent.run.warning':
          return `warning: ${event.payload.reason}`;
        case 'agent.tool.completed':
          return `tool ${event.payload.toolCallId} ${event.payload.status}: ${event.payload.summary}`;
        default:
          return event.kind;
      }
    })
    .join('\n');
}
