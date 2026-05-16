import { afterAll, beforeAll, describe, it } from 'vitest';
import { runSandboxConformance } from '@zuno-ai/sandbox/conformance';
import type { ProvisionedWorkspace, SnapshotId } from '@zuno-ai/sandbox/interface';
import { createDaytonaSandbox, type DaytonaSandboxTestHooks } from './index.js';

// Conformance against the real Daytona API is an opt-in path: it requires
// network, vendor credentials, and real spend. Gate it behind both an env
// flag and the presence of the API key. CI without creds stays green.
const apiKey = process.env['DAYTONA_API_KEY'];
const apiUrl = process.env['DAYTONA_API_URL'] ?? 'https://app.daytona.io/api';
const enabled = process.env['RUN_REAL_VENDOR'] === '1' && apiKey !== undefined;

describe.skipIf(!enabled)('Daytona Sandbox conformance (RUN_REAL_VENDOR=1)', () => {
  let sandbox: ReturnType<typeof createDaytonaSandbox>;
  let testHooks: DaytonaSandboxTestHooks;
  let seedSnapshot: SnapshotId | undefined;
  let seedWorkspace: ProvisionedWorkspace;

  beforeAll(async () => {
    if (apiKey === undefined) throw new Error('unreachable: gate above');
    // 5-minute Daytona-side auto-delete timer is a safety net: a crashed
    // conformance test can't leak sandboxes against the account's
    // concurrent-sandbox quota. The pause/resume spec completes in
    // seconds, well within the 5-minute window. Production leaves this
    // unset (-1, never) so the lifecycle janitor owns destroy timing.
    sandbox = createDaytonaSandbox({
      apiKey,
      apiUrl,
      autoDeleteIntervalMinutes: 5,
    });
    testHooks = sandbox.__testHooks;
    const provision = await sandbox.provisionWorkspace({});
    if (!provision.isOk()) throw new Error(`provision failed: ${JSON.stringify(provision.error)}`);
    seedWorkspace = provision.value;
    seedSnapshot = provision.value.baseSnapshot;
  }, 600_000);

  afterAll(() => {
    void seedSnapshot;
  });

  runSandboxConformance({
    create: () => {
      if (seedSnapshot === undefined) throw new Error('beforeAll did not initialize seedSnapshot');
      return Promise.resolve({
        sandbox,
        seedSnapshot,
        seedWorkspace,
        teardown: async () => {
          // Working copies are torn down by the conformance afterEach via
          // sandbox.destroyWorkingCopy. Each test creates fresh ones.
        },
        // Wire the cache-drop hook so the cross-process recovery spec
        // exercises Daytona's label-based recovery path against a real
        // account. local-docker doesn't supply this hook (no cache to
        // drop) and the spec skips there cleanly.
        dropCache: () => {
          testHooks.dropCache();
        },
      });
    },
  });

  it('placeholder so the describe block always registers at least one spec', () => {
    // The real specs come from runSandboxConformance.
  });
});
