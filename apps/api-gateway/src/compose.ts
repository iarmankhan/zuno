import { createAgentLoop, type AgentLoop } from '@zuno/agent-loop';
import { createBuiltinMemory } from '@zuno/memory';
import { createDockerSandbox } from '@zuno/sandbox-local-docker';
import { createFsSkillRepository } from '@zuno/skills';
import { createPostgresStorage } from '@zuno/storage';
import type { Env } from './env.js';

export interface Composed {
  readonly agentLoop: AgentLoop;
}

export function compose(env: Env): Composed {
  const storage = createPostgresStorage({ connectionString: env.DATABASE_URL });
  const sandbox = createDockerSandbox({
    baseImage: env.SANDBOX_BASE_IMAGE,
    workspaceMountRoot: '/var/zuno/workspaces',
  });
  const memory = createBuiltinMemory(storage);
  const skills = createFsSkillRepository({
    orgSkillsRoot: 'org-active-skills',
    userSkillsRoot: 'user-skills',
    repoSkillsRoot: '.zuno/skills',
  });
  const agentLoop = createAgentLoop({
    storage,
    sandbox,
    memory,
    skills,
    model: { id: 'claude-sonnet-4-6', apiKey: env.MODEL_API_KEY },
  });
  return { agentLoop };
}
