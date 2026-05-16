import type { LanguageModel } from 'ai';
import type { Tool } from '@zuno-ai/shared';
import type { Storage } from '@zuno-ai/storage/interface';
import type { ExecutionSandbox, Sandbox, WorkspaceController } from '@zuno-ai/sandbox/interface';
import type { MemoryProvider } from '@zuno-ai/memory/interface';
import type { SkillRepository } from '@zuno-ai/skills/interface';
import type { TokenAdapter } from './token-adapter.js';
import type { SandboxEnvPolicy } from './provision.js';

export interface AgentLoopDeps {
  readonly storage: Storage;
  /**
   * Legacy combined dependency. Managed providers like Daytona and
   * local-docker still satisfy both the execution and lifecycle roles,
   * so callers can keep passing this during the migration.
   */
  readonly sandbox?: Sandbox;
  /**
   * Thin execution dependency used by the tool layer. Prefer this over
   * `sandbox` in new composition roots.
   */
  readonly executionSandbox?: ExecutionSandbox;
  /**
   * Lifecycle / provisioning dependency used by lazy provisioning and
   * failure cleanup. Prefer this over `sandbox` in new composition roots.
   */
  readonly workspaceController?: WorkspaceController;
  readonly sandboxKind?: string;
  readonly memory: MemoryProvider;
  readonly skills: SkillRepository;
  readonly model: LanguageModel;
  /**
   * Provider-aware token counter + active model's context window. When
   * unset, compaction falls back to a 4-chars-per-token heuristic with a
   * 200k window. Plug a real tokenizer here from the composition root.
   */
  readonly tokenAdapter?: TokenAdapter;
  /**
   * Strict allowlist of host env vars eligible for passthrough into the
   * sandbox at lazy-provision time. NOT a forwarder — only listed names
   * leave the gateway. Org secrets win on collision (DB-side wins).
   * Defaults to `{ passthroughNames: [] }` when unset.
   */
  readonly sandboxEnvPolicy?: SandboxEnvPolicy;
  /**
   * Source of host env values eligible for passthrough. Defaults to
   * `process.env`; tests override to prove the strict-allowlist
   * contract.
   */
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
  /**
   * Override the default Zuno system prompt. When unset, the loop
   * falls back to the bundled "general-purpose autonomous agent"
   * prompt. Embedded callers (e.g. Kepler authoring tasks) supply a
   * task-specific prompt here so the conversation transcript stays
   * clean. Always-loaded skills, memory snapshots, and the grace-turn
   * notice are appended on top regardless.
   */
  readonly systemPrompt?: string;
  /**
   * Caller-supplied tools appended after the built-in + memory tool
   * union. Tool names must not collide with built-ins or the memory
   * tool — the loop does no de-duplication.
   */
  readonly extraTools?: readonly Tool[];
  /**
   * When set, only built-in tools whose `name` appears in this list are
   * registered. Memory and `extraTools` are unaffected. Use to drop
   * capabilities the embedded task should not have (e.g. omit
   * `delegate_task` for a connector-discovery agent). When unset, all
   * built-ins are registered (current behavior).
   */
  readonly builtinAllowList?: readonly string[];
}

export function resolveExecutionSandbox(deps: AgentLoopDeps): ExecutionSandbox {
  return deps.executionSandbox ?? deps.sandbox ?? missingSandbox('execution');
}

export function resolveWorkspaceController(deps: AgentLoopDeps): WorkspaceController {
  return deps.workspaceController ?? deps.sandbox ?? missingSandbox('lifecycle');
}

function missingSandbox(role: string): never {
  throw new Error(`AgentLoopDeps is missing a sandbox dependency for ${role}`);
}
