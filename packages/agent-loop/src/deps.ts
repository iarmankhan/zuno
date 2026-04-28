import type { LanguageModelV1 } from 'ai';
import type { Storage } from '@zuno/storage/interface';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { MemoryProvider } from '@zuno/memory/interface';
import type { SkillRepository } from '@zuno/skills/interface';
import type { TokenAdapter } from './token-adapter.js';
import type { SandboxEnvPolicy } from './provision.js';

export interface AgentLoopDeps {
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly memory: MemoryProvider;
  readonly skills: SkillRepository;
  readonly model: LanguageModelV1;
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
}
