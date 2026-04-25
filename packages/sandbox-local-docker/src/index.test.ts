import { execSync } from 'node:child_process';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { runSandboxConformance } from '@zuno/sandbox/conformance';
import { orgId, repoId } from '@zuno/shared';
import type { ProvisionedWorkspace, Sandbox, SnapshotId } from '@zuno/sandbox/interface';
import { createDockerSandbox } from './index.js';

const TEST_BASE_IMAGE = 'zuno-test-base:latest';

function dockerAvailable(): boolean {
  try {
    execSync('docker info', { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

function buildTestBaseImage(): void {
  // Build a base image that contains a bare git repo at /seed.git. Tests then
  // pass gitRemote: '/seed.git' to provisionWorkspace, which runs `git clone
  // /seed.git /workspace` *inside* the container — no host bind mount needed
  // (Docker Desktop / OrbStack don't reliably expose tmpdir into containers).
  const dockerfile = `FROM node:22-bookworm
RUN git config --global user.email t@t && git config --global user.name Tester && \\
    mkdir -p /seed-src && cd /seed-src && \\
    printf '# fixture\\nseed file for sandbox tests\\n' > README.md && \\
    printf '{"name":"fixture","private":true}\\n' > package.json && \\
    git init -q && git add . && git commit -q -m initial && git branch -M main && \\
    cd / && git clone --bare /seed-src /seed.git && rm -rf /seed-src
`;
  execSync(`docker build -t ${TEST_BASE_IMAGE} -`, {
    input: dockerfile,
    stdio: ['pipe', 'inherit', 'inherit'],
    timeout: 300_000,
  });
}

describe.skipIf(!dockerAvailable())('Local Docker Sandbox', () => {
  let sandbox: Sandbox;
  let seedSnapshot: SnapshotId | undefined;
  let seedWorkspace: ProvisionedWorkspace;

  beforeAll(async () => {
    buildTestBaseImage();
    sandbox = createDockerSandbox({ baseImage: TEST_BASE_IMAGE });

    const provision = await sandbox.provisionWorkspace({
      orgId: orgId('00000000-0000-7000-8000-000000000001'),
      repoId: repoId('00000000-0000-7000-8000-000000000002'),
      gitRemote: '/seed.git',
      defaultBranch: 'main',
    });
    if (!provision.isOk()) throw new Error(`provision failed: ${JSON.stringify(provision.error)}`);
    seedWorkspace = provision.value;
    seedSnapshot = provision.value.baseSnapshot;
  }, 600_000);

  afterAll(() => {
    if (seedSnapshot !== undefined) {
      try {
        execSync(`docker rmi -f ${seedSnapshot}`, { stdio: 'ignore', timeout: 30_000 });
      } catch {
        // best-effort
      }
    }
  });

  // Hand the conformance suite a factory that hands back the shared sandbox
  // + seed snapshot/workspace. Conformance itself creates fresh working copies
  // per test and tears them down via destroyWorkingCopy in its afterEach.
  runSandboxConformance({
    create: () => {
      if (seedSnapshot === undefined) throw new Error('beforeAll did not initialize seedSnapshot');
      return Promise.resolve({
        sandbox,
        seedSnapshot,
        seedWorkspace,
        teardown: async () => {
          // working copies torn down in conformance afterEach via destroyWorkingCopy
        },
      });
    },
  });

  it('describe.skipIf placeholder so the suite has at least one stable spec', () => {
    // Sentinel — the real specs come from runSandboxConformance.
  });
});
