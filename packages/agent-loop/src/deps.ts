import type { LanguageModelV1 } from 'ai';
import type { Storage } from '@zuno/storage/interface';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { MemoryProvider } from '@zuno/memory/interface';
import type { SkillRepository } from '@zuno/skills/interface';
import type { TokenAdapter } from './token-adapter.js';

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
}
