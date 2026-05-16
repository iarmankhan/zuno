import { execSync } from 'node:child_process';
import { afterAll, beforeAll, describe, it } from 'vitest';
import { runSandboxConformance } from '@zuno-ai/sandbox/conformance';
import type { ProvisionedWorkspace, Sandbox, SnapshotId } from '@zuno-ai/sandbox/interface';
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
  // The base image just needs the tooling preinstalled. Cloning is the
  // agent's job via `bash` — the harness no longer knows about git or any
  // specific repo. Conformance tests exercise read/write/edit/exec/etc.
  // against an empty `/workspace`.
  const dockerfile = `FROM node:22-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \\
    git curl jq ripgrep ca-certificates \\
    && rm -rf /var/lib/apt/lists/*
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

    const provision = await sandbox.provisionWorkspace({});
    if (!provision.isOk()) throw new Error(`provision failed: ${JSON.stringify(provision.error)}`);
    seedWorkspace = provision.value;
    seedSnapshot = provision.value.baseSnapshot;
  }, 600_000);

  afterAll(() => {
    // No image to clean up — provisionWorkspace returns the existing base
    // image ref unchanged. Best-effort no-op kept so the structure matches
    // the original signature; remove if it never grows back.
    void seedSnapshot;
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
