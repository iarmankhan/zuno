import process from 'node:process';
import { createAgentLoop } from '@zuno-ai/agent-loop';
import { DEV_ORG_ID, DEV_USER_ID } from '@zuno-ai/auth';
import { createBuiltinMemory } from '@zuno-ai/memory';
import { createFsSkillRepository } from '@zuno-ai/skills';
import { type SessionId } from '@zuno-ai/shared';
import { createAnthropicModel, createAnthropicVertexModel, createGeminiVertexModel, createOpenAIModel } from '../../apps/api-gateway/src/model-factories.js';
import { createTokenAdapter } from '../../apps/api-gateway/src/token-adapter-factory.js';
import { createHarborBridgeSandbox } from './bridge-sandbox.js';
import { createMemoryStorage } from './memory-storage.js';

interface Args {
  readonly bridgeUrl: string;
  readonly instruction: string;
  readonly sandboxRef: string;
  readonly iterationBudget: number;
  readonly turnTimeoutMs: number;
  readonly totalTimeoutMs: number;
}

const args = parseArgs(process.argv.slice(2));
console.error(`[zuno-harbor] starting bridge=${args.bridgeUrl} sandboxRef=${args.sandboxRef} budget=${String(args.iterationBudget)}`);
const storage = createMemoryStorage();
const sandbox = createHarborBridgeSandbox({ bridgeUrl: args.bridgeUrl });
const memory = createBuiltinMemory(storage);
const skills = createFsSkillRepository({
  orgSkillsRoot: '/tmp/zuno-no-skills-org',
  userSkillsRoot: '/tmp/zuno-no-skills-user',
  repoSkillsRoot: '.zuno/skills',
});
const { modelProvider, modelId, model } = composeModelFromEnv();
const tokenAdapter = createTokenAdapter(modelProvider, modelId);
const loop = createAgentLoop({
  storage,
  sandbox,
  executionSandbox: sandbox,
  workspaceController: sandbox,
  memory,
  skills,
  model,
  tokenAdapter,
  sandboxKind: 'harbor-bridge',
});

const session = await storage.createSession({
  orgId: DEV_ORG_ID,
  actor: { kind: 'user', userId: DEV_USER_ID },
  iterationBudget: args.iterationBudget,
});
if (!session.isOk()) throw new Error(`createSession failed: ${JSON.stringify(session.error)}`);
const sid: SessionId = session.value.id;
console.error(`[zuno-harbor] session=${String(sid)} created`);

const workspace = await storage.upsertWorkspace({
  orgId: DEV_ORG_ID,
  sandboxKind: `attached:harbor:${String(sid).slice(0, 8)}`,
  sandboxRef: args.sandboxRef,
  status: 'ready',
});
if (!workspace.isOk()) throw new Error(`upsertWorkspace failed: ${JSON.stringify(workspace.error)}`);

const attached = await sandbox.attachWorkingCopy({
  workspaceId: workspace.value.id,
  sessionId: sid,
  sandboxRef: args.sandboxRef,
  branchName: `harbor/${String(sid).slice(0, 8)}`,
  env: {},
});
if (!attached.isOk()) throw new Error(`attachWorkingCopy failed: ${JSON.stringify(attached.error)}`);
console.error(`[zuno-harbor] attached workingCopy=${String(attached.value.workingCopyId)} ref=${attached.value.sandboxRef}`);

const wcRow = await storage.createWorkingCopy({
  id: attached.value.workingCopyId,
  workspaceId: workspace.value.id,
  sessionId: sid,
  sandboxRef: attached.value.sandboxRef,
  branchName: `harbor/${String(sid).slice(0, 8)}`,
});
if (!wcRow.isOk()) throw new Error(`createWorkingCopy row failed: ${JSON.stringify(wcRow.error)}`);
await storage.setSessionWorkspace(sid, workspace.value.id, attached.value.workingCopyId);
await storage.setWorkspaceState(sid, 'active', null, attached.value.workingCopyId);

const appended = await storage.appendMessage({
  sessionId: sid,
  role: 'user',
  parts: [{ type: 'text', text: args.instruction }],
});
if (!appended.isOk()) throw new Error(`appendMessage failed: ${JSON.stringify(appended.error)}`);
await storage.updateSessionState(sid, { kind: 'running' });

let outcome: string | null = null;
let failureReason: string | null = null;
let emptyAssistantStreak = 0;
const startedAt = Date.now();
for (let i = 0; i < args.iterationBudget + 2; i += 1) {
  const elapsedMs = Date.now() - startedAt;
  if (elapsedMs >= args.totalTimeoutMs) {
    outcome = 'failed';
    failureReason = `runner_total_timeout_${String(args.totalTimeoutMs)}ms`;
    console.error(`[zuno-harbor] total timeout after ${String(elapsedMs)}ms`);
    break;
  }
  console.error(`[zuno-harbor] turn=${String(i + 1)} begin`);
  let turn;
  try {
    turn = await withTimeout(
      loop.runTurn({ sessionId: sid }),
      args.turnTimeoutMs,
      `turn_${String(i + 1)}_timeout_${String(args.turnTimeoutMs)}ms`,
    );
  } catch (error) {
    outcome = 'failed';
    failureReason = error instanceof Error ? error.message : String(error);
    console.error(`[zuno-harbor] turn=${String(i + 1)} timeout_or_crash=${failureReason}`);
    const messagesNow = await storage.getMessages(sid);
    if (messagesNow.isOk()) {
      console.error(`[zuno-harbor] turn=${String(i + 1)} last_message_parts=${summarizeLastMessage(messagesNow.value)}`);
    }
    const eventsNow = await storage.getEvents(sid);
    if (eventsNow.isOk()) {
      console.error(`[zuno-harbor] turn=${String(i + 1)} recent_events=${summarizeRecentEvents(eventsNow.value)}`);
    }
    break;
  }
  if (!turn.isOk()) {
    outcome = 'runner_error';
    failureReason = JSON.stringify(turn.error);
    console.error(`[zuno-harbor] turn=${String(i + 1)} runner_error=${failureReason}`);
    break;
  }
  outcome = turn.value.outcome.kind;
  if (turn.value.outcome.kind === 'failed') failureReason = turn.value.outcome.reason;
  const messagesNow = await storage.getMessages(sid);
  if (messagesNow.isOk() && isEmptyAssistantTurn(messagesNow.value)) {
    emptyAssistantStreak += 1;
    console.error(`[zuno-harbor] turn=${String(i + 1)} empty_assistant_streak=${String(emptyAssistantStreak)}`);
    if (emptyAssistantStreak >= 3) {
      outcome = 'failed';
      failureReason = 'empty_assistant_turns';
      console.error('[zuno-harbor] failing fast on repeated empty assistant turns');
      break;
    }
  } else {
    emptyAssistantStreak = 0;
  }
  if (messagesNow.isOk()) {
    console.error(
      `[zuno-harbor] turn=${String(i + 1)} messages=${String(messagesNow.value.length)} lastRole=${String(messagesNow.value.at(-1)?.role ?? 'none')}`,
    );
    console.error(`[zuno-harbor] turn=${String(i + 1)} last_message_parts=${summarizeLastMessage(messagesNow.value)}`);
  }
  console.error(`[zuno-harbor] turn=${String(i + 1)} outcome=${turn.value.outcome.kind}`);
  if (turn.value.outcome.kind !== 'continue') break;
}

const finalSession = await storage.getSession(sid);
const finalMessages = await storage.getMessages(sid);
const finalEvents = await storage.getEvents(sid);

const totalTokensIn = sumCostEvents(finalEvents.isOk() ? finalEvents.value : [], 'tokensIn');
const totalTokensOut = sumCostEvents(finalEvents.isOk() ? finalEvents.value : [], 'tokensOut');

const result = {
  sessionId: String(sid),
  outcome,
  failureReason,
  state: finalSession.isOk() ? finalSession.value.state : null,
  workspaceState: finalSession.isOk() ? finalSession.value.workspaceState : null,
  workingCopyId: finalSession.isOk() ? finalSession.value.workingCopyId : null,
  messages: finalMessages.isOk() ? finalMessages.value : [],
  events: finalEvents.isOk() ? finalEvents.value : [],
  nInputTokens: totalTokensIn,
  nOutputTokens: totalTokensOut,
};

console.error(`[zuno-harbor] final outcome=${String(outcome)} failureReason=${String(failureReason)}`);
console.log(JSON.stringify(result, null, 2));

function parseArgs(argv: readonly string[]): Args {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    values.set(argv[i] ?? '', argv[i + 1] ?? '');
  }
  const bridgeUrl = values.get('--bridge-url');
  const instruction = values.get('--instruction');
  const sandboxRef = values.get('--sandbox-ref') ?? '.';
  const iterationBudget = Number.parseInt(values.get('--iteration-budget') ?? '24', 10);
  const turnTimeoutMs = Number.parseInt(values.get('--turn-timeout-ms') ?? '45000', 10);
  const totalTimeoutMs = Number.parseInt(values.get('--total-timeout-ms') ?? '180000', 10);
  if (bridgeUrl === undefined || instruction === undefined) {
    throw new Error('Usage: --bridge-url <url> --instruction <text> [--sandbox-ref <path>] [--iteration-budget <n>] [--turn-timeout-ms <ms>] [--total-timeout-ms <ms>]');
  }
  return { bridgeUrl, instruction, sandboxRef, iterationBudget, turnTimeoutMs, totalTimeoutMs };
}

function composeModelFromEnv(): {
  readonly modelProvider: 'anthropic' | 'anthropic-vertex' | 'gemini-vertex' | 'openai';
  readonly modelId: string;
  readonly model: ReturnType<typeof createAnthropicModel>;
} {
  const modelProvider =
    (process.env['MODEL_PROVIDER'] as 'anthropic' | 'anthropic-vertex' | 'gemini-vertex' | 'openai' | undefined) ??
    'gemini-vertex';
  const modelId = process.env['MODEL_ID'] ?? 'gemini-2.5-flash';
  switch (modelProvider) {
    case 'anthropic': {
      const apiKey = requireEnv('MODEL_API_KEY');
      return { modelProvider, modelId, model: createAnthropicModel({ modelId, apiKey }) };
    }
    case 'openai': {
      const apiKey = requireEnv('MODEL_API_KEY');
      return { modelProvider, modelId, model: createOpenAIModel({ modelId, apiKey }) };
    }
    case 'anthropic-vertex': {
      return {
        modelProvider,
        modelId,
        model: createAnthropicVertexModel({
          modelId,
          project: requireEnv('GCP_PROJECT', 'VERTEX_AI_PROJECT_ID'),
          location: requireEnv('GCP_LOCATION', 'VERTEX_AI_LOCATION'),
          ...(resolveVertexServiceAccountKey() !== undefined
            ? { serviceAccountKey: resolveVertexServiceAccountKey() }
            : {}),
        }),
      };
    }
    case 'gemini-vertex': {
      return {
        modelProvider,
        modelId,
        model: createGeminiVertexModel({
          modelId,
          project: requireEnv('GCP_PROJECT', 'VERTEX_AI_PROJECT_ID'),
          location: requireEnv('GCP_LOCATION', 'VERTEX_AI_LOCATION'),
          ...(resolveVertexServiceAccountKey() !== undefined
            ? { serviceAccountKey: resolveVertexServiceAccountKey() }
            : {}),
        }),
      };
    }
  }
}

function requireEnv(primary: string, alias?: string): string {
  const value = process.env[primary] ?? (alias !== undefined ? process.env[alias] : undefined);
  if (value === undefined || value.length === 0) {
    throw new Error(`${primary}${alias !== undefined ? ` or ${alias}` : ''} is required`);
  }
  return value;
}

function resolveVertexServiceAccountKey(): string | undefined {
  return process.env['GCP_SERVICE_ACCOUNT_KEY'] ?? process.env['VERTEX_AI_SERVICE_ACCOUNT_KEY'];
}

function sumCostEvents(events: readonly { readonly event: { readonly kind: string; readonly payload: unknown } }[], key: 'tokensIn' | 'tokensOut'): number {
  return events.reduce((total, row) => {
    if (row.event.kind !== 'agent.run.cost_update') return total;
    const payload = row.event.payload;
    if (typeof payload !== 'object' || payload === null) return total;
    const value = (payload as Record<string, unknown>)[key];
    return total + (typeof value === 'number' ? value : 0);
  }, 0);
}

function isEmptyAssistantTurn(messages: readonly { readonly role: string; readonly parts?: readonly { readonly type: string; readonly text?: string; readonly state?: string }[] }[]): boolean {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return false;
  const parts = last.parts ?? [];
  const hasText = parts.some((part) => part.type === 'text' && typeof part.text === 'string' && part.text.trim().length > 0);
  const hasTool = parts.some((part) => part.type === 'dynamic-tool');
  return !hasText && !hasTool;
}

function summarizeLastMessage(messages: readonly { readonly role: string; readonly parts?: readonly Record<string, unknown>[] }[]): string {
  const last = messages.at(-1);
  if (last === undefined) return 'none';
  return JSON.stringify({
    role: last.role,
    parts: (last.parts ?? []).map((part) => {
      const base = { type: part['type'] };
      if (part['type'] === 'text') {
        const text = typeof part['text'] === 'string' ? part['text'] : '';
        return { ...base, textPreview: text.slice(0, 160) };
      }
      if (part['type'] === 'dynamic-tool') {
        return {
          ...base,
          toolName: part['toolName'],
          state: part['state'],
          inputPreview: previewJson(part['input']),
          outputPreview: previewJson(part['output']),
        };
      }
      return base;
    }),
  });
}

function summarizeRecentEvents(events: readonly { readonly event: { readonly kind: string; readonly payload: unknown } }[]): string {
  return JSON.stringify(
    events.slice(-8).map((event) => ({
      kind: event.event.kind,
      payloadPreview: previewJson(event.event.payload),
    })),
  );
}

function previewJson(value: unknown): string {
  try {
    const text = JSON.stringify(value);
    return text.length > 200 ? `${text.slice(0, 200)}...` : text;
  } catch {
    return '<unserializable>';
  }
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
