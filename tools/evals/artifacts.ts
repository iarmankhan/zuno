import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EventRow, Message, Storage } from '@zuno-ai/storage/interface';
import { eventSequence as brandEventSeq } from '@zuno-ai/shared';
import type { SessionId } from '@zuno-ai/shared';
import type { DeterministicScore, JudgeScore } from './types.js';

export interface ArtifactsInput {
  readonly runId: string;
  readonly taskId: string;
  readonly sessionId: SessionId;
  readonly prompt: string;
  readonly extraTurnTexts: readonly string[];
  readonly storage: Storage;
  readonly deterministic: DeterministicScore;
  readonly judge: JudgeScore | null;
  readonly scorerStdout: string;
}

/**
 * Dump the post-run session state under `evals/results/<runId>/<taskId>/`
 * for offline replay. Writes:
 *   - prompt.txt           — what was sent (initial + extra turns)
 *   - transcript.json      — every persisted message (Storage.getMessages)
 *   - events.json          — the agent_events stream (Storage.getEvents)
 *   - tool-calls.json      — tool invocations extracted from messages
 *   - score.json           — { pass, score, notes, scorerStdout }
 *   - judge-reasoning.txt  — judge.reasoning + failure_modes (when present)
 *
 * Same data shape as a real-session post-mortem; we don't build two
 * observability stories.
 */
export async function writeArtifacts(
  resultsRoot: string,
  input: ArtifactsInput,
): Promise<string> {
  const dir = join(resultsRoot, input.runId, input.taskId);
  mkdirSync(dir, { recursive: true });

  const promptText = [`# initial prompt\n\n${input.prompt}`]
    .concat(input.extraTurnTexts.map((t, i) => `# turn ${String(i + 2)}\n\n${t}`))
    .join('\n\n---\n\n');
  writeFileSync(join(dir, 'prompt.txt'), promptText, 'utf8');

  const messagesR = await input.storage.getMessages(input.sessionId);
  const messages: readonly Message[] = messagesR.isOk() ? messagesR.value : [];
  writeFileSync(join(dir, 'transcript.json'), JSON.stringify(messages, null, 2) + '\n', 'utf8');

  const eventsR = await input.storage.getEvents(input.sessionId, brandEventSeq(0));
  const events: readonly EventRow[] = eventsR.isOk() ? eventsR.value : [];
  writeFileSync(join(dir, 'events.json'), JSON.stringify(events, null, 2) + '\n', 'utf8');

  writeFileSync(
    join(dir, 'tool-calls.json'),
    JSON.stringify(extractToolCalls(messages), null, 2) + '\n',
    'utf8',
  );

  const scoreFile = {
    deterministic: input.deterministic,
    scorerStdout: input.scorerStdout,
    judge: input.judge,
  };
  writeFileSync(join(dir, 'score.json'), JSON.stringify(scoreFile, null, 2) + '\n', 'utf8');

  if (input.judge !== null) {
    const judgeText = `score: ${String(input.judge.score)}/100\npass: ${String(input.judge.pass)}\nconsensus: ${input.judge.consensus}\ncost: $${input.judge.costUsd.toFixed(4)}\n\nfailure modes:\n${input.judge.failureModes.map((f) => `  - ${f}`).join('\n')}\n\nreasoning:\n${input.judge.reasoning}\n\njudges:\n${input.judge.judges
      .map(
        (judge) =>
          `- ${judge.judgeId} (${judge.modelProvider}/${judge.modelId}) available=${String(judge.available)} pass=${String(judge.pass)} score=${String(judge.score)} cost=$${judge.costUsd.toFixed(4)}\n  failure modes: ${judge.failureModes.join(', ') || '(none)'}\n  reasoning: ${judge.reasoning}`,
      )
      .join('\n')}\n`;
    writeFileSync(join(dir, 'judge-reasoning.txt'), judgeText, 'utf8');
  }

  return dir;
}

interface ToolCallSlice {
  readonly toolName: string;
  readonly toolCallId: string;
  readonly state: string;
  readonly input: unknown;
  readonly output?: unknown;
  readonly errorText?: string;
}

function extractToolCalls(messages: readonly Message[]): readonly ToolCallSlice[] {
  const out: ToolCallSlice[] = [];
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type !== 'dynamic-tool') continue;
      const base: ToolCallSlice = {
        toolName: p.toolName,
        toolCallId: p.toolCallId,
        state: p.state,
        input: p.input,
      };
      if (p.state === 'output-available') {
        out.push({ ...base, output: p.output });
      } else if (p.state === 'output-error') {
        out.push({ ...base, errorText: p.errorText });
      } else {
        out.push(base);
      }
    }
  }
  return out;
}
