import { generateText } from 'ai';
import { z } from 'zod';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import type { EventRow, Message, Storage } from '@zuno/storage/interface';
import { eventSequence as brandEventSeq } from '@zuno/shared';
import type { SessionId } from '@zuno/shared';
import type { JudgeScore, RunnerConfig, TaskDef } from './types.js';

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
  readonly judgeModel: LanguageModelV3;
  readonly config: RunnerConfig;
}

/**
 * Run the LLM-judge for a task. The judge prompt template is the task's
 * `judge.md` content; the runner stitches in the agent transcript +
 * deterministic event slices. Output is constrained to a strict JSON
 * shape; anything else fails the parse and returns a hard `pass: false`
 * with the failure surfaced in `reasoning`.
 *
 * Cost: bounded by JUDGE_MAX_TOKENS + the input prompt size.
 */
export async function invokeJudge(input: InvokeJudgeInput): Promise<JudgeScore> {
  const messagesR = await input.storage.getMessages(input.sessionId);
  const eventsR = await input.storage.getEvents(input.sessionId, brandEventSeq(0));
  const transcript = renderTranscript(messagesR.isOk() ? messagesR.value : []);
  const eventSummary = renderEventSummary(eventsR.isOk() ? eventsR.value : []);
  const fullPrompt = buildJudgePrompt(input.task, transcript, eventSummary);

  const result = await generateText({
    model: input.judgeModel,
    prompt: fullPrompt,
    maxOutputTokens: JUDGE_MAX_TOKENS,
    temperature: 0,
  });

  const tokensIn = result.usage.inputTokens ?? 0;
  const tokensOut = result.usage.outputTokens ?? 0;
  const costUsd =
    (tokensIn * input.config.judgeCostPerMTokensIn +
      tokensOut * input.config.judgeCostPerMTokensOut) /
    1_000_000;

  const parsed = parseJudgeJson(result.text);
  if (parsed === null) {
    return {
      score: 0,
      pass: false,
      reasoning: `judge output did not parse as expected JSON. raw=${result.text.slice(0, 500)}`,
      failureModes: ['judge_parse_failed'],
      costUsd,
    };
  }
  return {
    score: parsed.score,
    pass: parsed.pass,
    reasoning: parsed.reasoning,
    failureModes: parsed.failure_modes,
    costUsd,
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
        } else {
          out.push(`[tool ${p.toolName} → ${p.state}] ${inputJson}`);
        }
      }
    }
  }
  return out.join('\n');
}

function renderEventSummary(events: readonly EventRow[]): string {
  // The judge doesn't need the full event stream; show it the kinds and
  // counts plus the terminal event.
  const counts = new Map<string, number>();
  let terminal: string | null = null;
  for (const ev of events) {
    counts.set(ev.event.kind, (counts.get(ev.event.kind) ?? 0) + 1);
    if (
      ev.event.kind === 'agent.run.completed' ||
      ev.event.kind === 'agent.run.failed' ||
      ev.event.kind === 'agent.run.split'
    ) {
      terminal = ev.event.kind;
    }
  }
  const lines: string[] = [];
  for (const [kind, n] of counts) {
    lines.push(`  ${kind}: ${String(n)}`);
  }
  return `terminal: ${terminal ?? 'none'}\nevent counts:\n${lines.join('\n')}`;
}

function parseJudgeJson(raw: string): z.infer<typeof JUDGE_OUTPUT_SCHEMA> | null {
  // Models occasionally wrap JSON in fences despite the instruction; strip
  // them before parsing.
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/u, '').replace(/```\s*$/u, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const validated = JUDGE_OUTPUT_SCHEMA.safeParse(parsed);
  return validated.success ? validated.data : null;
}
