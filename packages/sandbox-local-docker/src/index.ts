import type { Sandbox } from '@zuno/sandbox/interface';

export interface DockerSandboxConfig {
  readonly baseImage: string;
  readonly workspaceMountRoot: string;
  readonly defaultExecTimeoutMs?: number;
}

export function createDockerSandbox(_config: DockerSandboxConfig): Sandbox {
  throw new Error('createDockerSandbox: not yet implemented (M1)');
}
