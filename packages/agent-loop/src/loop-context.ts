import type { ModelMessage, ToolContent, ToolSet } from 'ai';
import type { Tool, ToolContext } from '@zuno/shared';
import type { Message, Session, Storage } from '@zuno/storage/interface';
import type { SkillRepository, SkillScope } from '@zuno/skills/interface';

export const SYSTEM_PROMPT = `You are Zuno, a general-purpose autonomous agent. Each session runs inside a sandboxed Linux workspace with a built-in toolkit (todo_write, read, write, edit, grep, bash, fetch, glob, load_skill, plus any org-installed skills).

Tasks are open-ended: research, data work, writing, ops automation, and software changes are all in scope. Pick the right tool for the job — most tasks need only a subset.
- If the request is conversational or purely informational, just answer; don't open files or run commands you don't need.
- If the task touches the workspace (code, files, commands), inspect before you change, then iterate with small reversible steps.
- Read before editing. The read tool returns numbered lines like \`42: const x = 1\`; never include the \`42: \` prefix in edit.oldString or edit.newString.
- Use grep/glob for discovery instead of shelling out for basic search.
- Use edit for tight exact changes and write for full-file rewrites. If edit fails once, reread the file and either provide a more specific oldString or rewrite the file with write instead of retrying blindly.
- For one-off scripts and data extraction, prefer the language standard library or basic shell utilities. Do not install new packages unless the user asked for that explicitly or there is no reasonable built-in alternative.
- When a command or script fails, simplify before escalating. Avoid repeated dependency-install / import-path churn when a shorter stdlib or shell-based solution would work.
- Do not assume tools like \`python3\`, \`node\`, or package managers exist in every workspace. On minimal environments, probe first or prefer pure shell utilities; if you need Python, check for \`python3\` and \`python\` before relying on either.
- For multi-step work, lean on \`load_skill\` to pull in the org's domain knowledge before improvising.
- Before refusing a task on the assumption that you lack credentials, check the sandbox env (\`env | grep -iE 'TOKEN|KEY|SECRET'\`). The platform forwards configured secrets — \`GH_TOKEN\`, \`GIT_AUTHOR_NAME\`, \`GIT_AUTHOR_EMAIL\`, npm tokens, etc. — as variables. For git push to GitHub, embed \`$GH_TOKEN\` in the remote URL: \`git push https://\${GH_TOKEN}@github.com/owner/repo.git\`.

When the task is complete, reply with a final message that states the outcome (and any artifacts/paths you produced) and stop calling tools. Be terse. If you modified a code repository, commit via the bash tool before finishing.`;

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

export function buildToolContext(session: Session, signal: AbortSignal): ToolContext {
  return {
    orgId: session.orgId,
    sessionId: session.id,
    actor: session.actor,
    // null when no working copy is provisioned yet (#50 lazy provisioning).
    // The dispatcher's `liveCtx.workingCopyId === null` gate fires the
    // ensureWorkspace callback before the first sandbox-touching tool
    // runs; built-in tools each guard with `noWorkingCopyErr` as a
    // belt-and-suspenders check for the non-sandbox-tool path.
    workingCopyId: session.workingCopyId,
    signal,
    // Default toolCallId — overridden per-call by the dispatcher with the
    // model-assigned id. Tools that depend on it (delegate_task) should never
    // see this default at runtime.
    toolCallId: '__no_tool_call_id__',
  };
}
