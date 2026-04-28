import type { ModelMessage, ToolContent, ToolSet } from 'ai';
import {
  workingCopyId as brandWorkingCopyId,
  type Tool,
  type ToolContext,
} from '@zuno/shared';
import type { Message, Session, Storage } from '@zuno/storage/interface';
import type { SkillRepository, SkillScope } from '@zuno/skills/interface';

export const SYSTEM_PROMPT = `You are Zuno, a coding agent that works inside a sandboxed Docker workspace.
You have a small set of built-in tools (read, write, edit, bash, fetch, glob, load_skill).
Use them to inspect and edit code, run tests, and iterate.
When the task is complete, reply with a final message describing what you did and stop calling tools.
Be terse. Commit your changes via the bash tool when finished.`;

/**
 * Concatenate the bodies of every always-loaded skill in the given scope
 * into a single system-prompt block, separated by skill-name headers.
 * Returns the empty string when no always-loaded skills are present.
 *
 * Bundled `org-rules` is the canonical example — its body lands in every
 * session's system prompt without an explicit `load_skill` call.
 */
export async function loadAlwaysLoadedSkillsBlock(
  skills: SkillRepository,
  scope: SkillScope,
): Promise<string> {
  const list = await skills.list(scope);
  if (!list.isOk()) return '';
  const alwaysLoaded = list.value.filter((s) => s.alwaysLoaded);
  if (alwaysLoaded.length === 0) return '';
  const sections: string[] = [];
  for (const summary of alwaysLoaded) {
    const loaded = await skills.load(scope, summary.name);
    if (!loaded.isOk()) continue;
    sections.push(`## ${summary.name}\n\n${loaded.value.body}`);
  }
  if (sections.length === 0) return '';
  return `# Always-loaded skills\n\n${sections.join('\n\n---\n\n')}`;
}

export async function loadSession(
  storage: Storage,
  sessionId: Session['id'],
): Promise<Session | null> {
  const r = await storage.getSession(sessionId);
  if (r.isOk()) return r.value;
  // Surface the real storage error instead of silently collapsing to null.
  // Otherwise runTurn maps every storage failure to `session_not_found`,
  // hiding schema/parse/connection failures behind a misleading label.
  console.warn(
    `[zuno/agent-loop] loadSession(${String(sessionId)}) failed: ${JSON.stringify(r.error)}`,
  );
  return null;
}

export async function loadModelMessages(
  storage: Storage,
  sessionId: Session['id'],
): Promise<readonly ModelMessage[]> {
  const r = await storage.getMessages(sessionId);
  if (!r.isOk()) return [];
  return uiMessagesToModelMessages(r.value);
}

/**
 * Convert UIMessage-shaped persisted rows to AI SDK ModelMessage form for
 * streamText. Text parts become string content; dynamic-tool parts in
 * `input-streaming` / `input-available` state become assistant tool calls;
 * `output-available` state emits both the call (so the model sees what was
 * invoked) and a tool message with the result. Reasoning, source, file,
 * and step-start parts are dropped at the boundary — the model doesn't
 * need them as input for the next turn.
 *
 * In v6 the agent's runtime tool calls are rendered as `dynamic-tool` parts
 * (we discriminate on `toolName` at runtime, not via TS template-literal
 * tool keys), so this function only inspects the dynamic-tool branch.
 */
export function uiMessagesToModelMessages(messages: readonly Message[]): readonly ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const msg of messages) {
    if (msg.role === 'system' || msg.role === 'user') {
      let text = '';
      for (const p of msg.parts) {
        if (p.type === 'text') text += p.text;
      }
      if (text.length === 0) continue;
      if (msg.role === 'system') out.push({ role: 'system', content: text });
      else out.push({ role: 'user', content: text });
      continue;
    }
    // msg.role === 'assistant' (the only remaining case in v6 — 'data' was removed)
    {
      const assistantContent: (
        | { type: 'text'; text: string }
        | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
      )[] = [];
      const toolResults: ToolContent = [];
      for (const p of msg.parts) {
        if (p.type === 'text') {
          assistantContent.push({ type: 'text', text: p.text });
          continue;
        }
        if (p.type !== 'dynamic-tool') continue;
        // v6 dynamic-tool part: { toolName, toolCallId, state, input, output? }
        if (p.state === 'input-streaming' || p.state === 'input-available') {
          assistantContent.push({
            type: 'tool-call',
            toolCallId: p.toolCallId,
            toolName: p.toolName,
            input: p.input,
          });
        } else if (p.state === 'output-available') {
          assistantContent.push({
            type: 'tool-call',
            toolCallId: p.toolCallId,
            toolName: p.toolName,
            input: p.input,
          });
          toolResults.push({
            type: 'tool-result',
            toolCallId: p.toolCallId,
            toolName: p.toolName,
            // Serialize once at the boundary. v6's `text` output variant
            // takes a string and avoids the unknown-to-JSONValue cast that
            // the `json` variant would require — the model sees the same
            // content either way.
            output: { type: 'text', value: JSON.stringify(p.output) },
          });
        }
      }
      if (assistantContent.length > 0) out.push({ role: 'assistant', content: assistantContent });
      if (toolResults.length > 0) out.push({ role: 'tool', content: toolResults });
    }
  }
  return out;
}

/**
 * Convert our Tool[] to AI SDK's tool registry. Tools are exposed without
 * `execute` because the agent loop dispatches them manually after streaming.
 *
 * AI SDK's ToolSet is `Record<string, CoreTool>`. With our omit-execute pattern
 * the inferred type matches structurally, so no cast is needed.
 */
export function buildAiSdkToolRegistry(tools: readonly Tool[]): ToolSet {
  const registry: ToolSet = {};
  for (const t of tools) {
    registry[t.name] = {
      description: t.description,
      inputSchema: t.inputSchema,
    };
  }
  return registry;
}

// Sentinel UUID used as a placeholder workingCopyId when the session
// has not yet provisioned a working copy (#50 lazy provisioning). Tools
// that actually need a real WC check `ctx.workingCopyId === null`
// upstream — this default is only consumed by tools that don't touch
// the sandbox.
const UNPROVISIONED_WORKING_COPY_SENTINEL =
  ['00000000', '0000', '0000', '0000', '000000000000'].join('-');

export function buildToolContext(session: Session, signal: AbortSignal): ToolContext {
  return {
    orgId: session.orgId,
    sessionId: session.id,
    actor: session.actor,
    workingCopyId:
      session.workingCopyId ?? brandWorkingCopyId(UNPROVISIONED_WORKING_COPY_SENTINEL),
    signal,
    // Default toolCallId — overridden per-call by the dispatcher with the
    // model-assigned id. Tools that depend on it (delegate_task) should never
    // see this default at runtime.
    toolCallId: '__no_tool_call_id__',
  };
}
