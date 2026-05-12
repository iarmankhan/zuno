import type { ProvisionedWorkspace, Sandbox, SnapshotId } from '../interface/index.js';
import { runSandboxBehaviorConformance } from './sandbox-behavior.js';

export interface ConformanceContext {
  readonly sandbox: Sandbox;
  /** A pre-provisioned snapshot the suite can branch new working copies from. */
  readonly seedSnapshot: SnapshotId;
  /** A pre-provisioned workspace metadata for tests that need it. */
  readonly seedWorkspace: ProvisionedWorkspace;
  /** Called after each test; impls clean up working copies, etc. */
  readonly teardown: () => Promise<void>;
  /**
   * Optional: drop the adapter's in-process cache so the conformance
   * suite can simulate a gateway restart and verify cross-process
   * recovery (the WorkingCopyId-is-durable contract). Adapters that
   * derive resource identity from the WC id alone (local-docker uses
   * deterministic container/volume names) don't need a cache and
   * therefore don't need to provide this hook — the recovery test
   * skips cleanly when absent.
   */
  readonly dropCache?: () => void | Promise<void>;
}

export interface ConformanceFactory {
  create(): Promise<ConformanceContext>;
}

export function runSandboxConformance(factory: ConformanceFactory): void {
  runSandboxBehaviorConformance(factory);
  // Future sub-suites (provision/destroy lifecycle, network policy, resource caps)
  // land here as their tickets ship.
}

export { runSandboxBehaviorConformance };
