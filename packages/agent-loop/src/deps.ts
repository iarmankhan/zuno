import type { LanguageModelV1 } from 'ai';
import type { Storage } from '@zuno/storage/interface';
import type { Sandbox } from '@zuno/sandbox/interface';
import type { MemoryProvider } from '@zuno/memory/interface';
import type { SkillRepository } from '@zuno/skills/interface';

export interface AgentLoopDeps {
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly memory: MemoryProvider;
  readonly skills: SkillRepository;
  readonly model: LanguageModelV1;
}
