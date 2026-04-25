import { createAgentLoop, createAnthropicModel, type AgentLoop } from '@zuno/agent-loop';
import { createBuiltinMemory } from '@zuno/memory';
import { createDockerSandbox } from '@zuno/sandbox-local-docker';
import { createFsSkillRepository } from '@zuno/skills';
import { createPostgresStorage } from '@zuno/storage';
import type { Storage } from '@zuno/storage/interface';
import type { Env } from './env.js';

export interface Composed {
  readonly agentLoop: AgentLoop;
  readonly storage: Storage;
  readonly authConfig: { readonly devBypass: boolean; readonly internalToken: string };
}

export function compose(env: Env): Composed {
  const storage = createPostgresStorage({ connectionString: env.DATABASE_URL });
  const sandbox = createDockerSandbox({ baseImage: env.SANDBOX_BASE_IMAGE });
  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: 'org-active-skills',
    userSkillsRoot: 'user-skills',
    repoSkillsRoot: '.zuno/skills',
  });
  const model = createAnthropicModel({
    modelId: env.MODEL_ID,
    apiKey: env.MODEL_API_KEY,
  });
  const agentLoop = createAgentLoop({ storage, sandbox, memory, skills, model });
  const authConfig = {
    devBypass: env.ZUNO_DEV_AUTH_BYPASS === 'true',
    internalToken: env.CRON_INTERNAL_TOKEN,
  };
  return { agentLoop, storage, authConfig };
}
