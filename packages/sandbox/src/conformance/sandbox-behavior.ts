import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sessionId, workingCopyId, type WorkingCopyId } from '@zuno-ai/shared';
import type { ConformanceContext, ConformanceFactory } from './index.js';
import type { Sandbox } from '../interface/index.js';

export function runSandboxBehaviorConformance(factory: ConformanceFactory): void {
  describe('Sandbox conformance: behavior', () => {
    let ctx: ConformanceContext;
    let sandbox: Sandbox;
    const liveCopies: WorkingCopyId[] = [];

    async function newWorkingCopy(): Promise<WorkingCopyId> {
      const r = await sandbox.createWorkingCopy({
        workspaceId: ctx.seedWorkspace.workspaceId,
        sessionId: sessionId(`00000000-0000-7000-8000-${Date.now().toString(16).padStart(12, '0')}`),
        fromSnapshot: ctx.seedSnapshot,
        branchName: `test-${Date.now().toString()}-${String(liveCopies.length)}`,
      });
      if (!r.isOk()) throw new Error(`createWorkingCopy failed: ${JSON.stringify(r.error)}`);
      liveCopies.push(r.value.workingCopyId);
      return r.value.workingCopyId;
    }

    beforeEach(async () => {
      ctx = await factory.create();
      sandbox = ctx.sandbox;
    });

    afterEach(async () => {
      for (const id of liveCopies.splice(0)) {
        await sandbox.destroyWorkingCopy(id);
      }
      await ctx.teardown();
    });

    it('1. provision → createWorkingCopy → /workspace exists and is empty', async () => {
      const id = await newWorkingCopy();
      // Workspace starts empty — the harness no longer seeds anything. Agent
      // populates via bash.
      const r = await sandbox.exec(
        id,
        { command: 'ls -A /workspace | wc -l' },
        new AbortController().signal,
      );
      expect(r.isOk()).toBe(true);
      if (r.isOk()) {
        expect(r.value.exitCode).toBe(0);
        expect(r.value.stdout.trim()).toBe('0');
      }
    });

    it('2. writeFile then readFile roundtrip', async () => {
      const id = await newWorkingCopy();
      const w = await sandbox.writeFile(id, { path: 'note.txt', content: 'hello\nworld\n' });
      expect(w.isOk()).toBe(true);
      const r = await sandbox.readFile(id, { path: 'note.txt' });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.content).toBe('hello\nworld\n');
    });

    it('3. editFile exact-once: success', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'a.txt', content: 'foo bar baz' });
      const r = await sandbox.editFile(id, { path: 'a.txt', oldString: 'bar', newString: 'BAZ' });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.occurrencesReplaced).toBe(1);
      const after = await sandbox.readFile(id, { path: 'a.txt' });
      if (after.isOk()) expect(after.value.content).toBe('foo BAZ baz');
    });

    it('4. editFile no match: execution_failed err', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'a.txt', content: 'foo bar' });
      const r = await sandbox.editFile(id, { path: 'a.txt', oldString: 'qux', newString: 'X' });
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('execution_failed');
    });

    it('5. editFile multi-match without replaceAll: err', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'a.txt', content: 'x x x' });
      const r = await sandbox.editFile(id, { path: 'a.txt', oldString: 'x', newString: 'Y' });
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('execution_failed');
    });

    it('6. editFile multi-match with replaceAll=true: replaces all, returns count', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'a.txt', content: 'x.x.x' });
      const r = await sandbox.editFile(id, {
        path: 'a.txt',
        oldString: 'x',
        newString: 'YY',
        replaceAll: true,
      });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.occurrencesReplaced).toBe(3);
      const after = await sandbox.readFile(id, { path: 'a.txt' });
      if (after.isOk()) expect(after.value.content).toBe('YY.YY.YY');
    });

    it('7. glob returns expected paths', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'src/foo.ts', content: 'a' });
      await sandbox.writeFile(id, { path: 'src/bar.ts', content: 'b' });
      await sandbox.writeFile(id, { path: 'src/baz.js', content: 'c' });
      const r = await sandbox.glob(id, { pattern: '*.ts', cwd: 'src' });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) {
        expect(r.value.paths.sort()).toEqual(['bar.ts', 'foo.ts']);
      }
    });

    it('8. exec: stdout/stderr/exitCode for echo + stderr + exit 7', async () => {
      const id = await newWorkingCopy();
      const r = await sandbox.exec(
        id,
        { command: 'echo hello && echo bye 1>&2 && exit 7' },
        new AbortController().signal,
      );
      expect(r.isOk()).toBe(true);
      if (r.isOk()) {
        expect(r.value.stdout).toContain('hello');
        expect(r.value.stderr).toContain('bye');
        expect(r.value.exitCode).toBe(7);
      }
    });

    it('9. exec long-running + AbortSignal.abort(): cancels, timeout-shaped err', async () => {
      const id = await newWorkingCopy();
      const ac = new AbortController();
      setTimeout(() => {
        ac.abort();
      }, 200);
      const r = await sandbox.exec(id, { command: 'sleep 30' }, ac.signal);
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('timeout');
    });

    it('10. exec exceeding timeoutMs: timeout err', async () => {
      const id = await newWorkingCopy();
      const r = await sandbox.exec(
        id,
        { command: 'sleep 30', timeoutMs: 200 },
        new AbortController().signal,
      );
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('timeout');
    });

    it('11. fetchHttp: no allowlist allows', async () => {
      const id = await newWorkingCopy();
      const r = await sandbox.fetchHttp(
        id,
        { url: 'https://example.com/' },
        new AbortController().signal,
      );
      // Network may be unavailable in some environments; accept ok or unavailable-shaped
      // execution_failed. The contract under test is that the allowlist gate passed.
      if (r.isErr()) {
        expect(r.error.kind === 'execution_failed' || r.error.kind === 'timeout').toBe(true);
      } else {
        expect(r.value.status).toBeGreaterThan(0);
      }
    });

    it('12. two parallel exec calls against the same workingCopyId share the filesystem', async () => {
      const id = await newWorkingCopy();
      const [a, b] = await Promise.all([
        sandbox.exec(id, { command: 'echo A > a.flag' }, new AbortController().signal),
        sandbox.exec(id, { command: 'echo B > b.flag' }, new AbortController().signal),
      ]);
      expect(a.isOk()).toBe(true);
      expect(b.isOk()).toBe(true);

      const list = await sandbox.exec(id, { command: 'cat a.flag b.flag' }, new AbortController().signal);
      expect(list.isOk()).toBe(true);
      if (list.isOk()) {
        expect(list.value.stdout).toContain('A');
        expect(list.value.stdout).toContain('B');
      }
    });

    it('13. pause + resume preserves files written before pause', async () => {
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'kept.txt', content: 'persistent' });

      const pause = await sandbox.pauseWorkingCopy(id);
      expect(pause.isOk()).toBe(true);

      const resume = await sandbox.resumeWorkingCopy(id);
      expect(resume.isOk()).toBe(true);

      const r = await sandbox.readFile(id, { path: 'kept.txt' });
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.content).toBe('persistent');
    });

    it('14. destroyWorkingCopy then any op returns not_provisioned', async () => {
      const id = await newWorkingCopy();
      const destroy = await sandbox.destroyWorkingCopy(id);
      expect(destroy.isOk()).toBe(true);
      // Pop the destroyed id from liveCopies so afterEach doesn't double-destroy.
      const idx = liveCopies.indexOf(id);
      if (idx !== -1) liveCopies.splice(idx, 1);

      const r = await sandbox.readFile(id, { path: 'note.txt' });
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('not_provisioned');
    });

    it('15. health() returns ok when daemon reachable', async () => {
      const r = await sandbox.health();
      expect(r.isOk()).toBe(true);
      if (r.isOk()) expect(r.value.ok).toBe(true);
    });

    it('not_provisioned for a synthetic working copy id', async () => {
      const r = await sandbox.readFile(workingCopyId('00000000-0000-0000-0000-000000000000'), {
        path: 'note.txt',
      });
      expect(r.isErr()).toBe(true);
      if (r.isErr()) expect(r.error.kind).toBe('not_provisioned');
    });

    // Adapters that hold an in-process cache (e.g. Daytona's wcId →
    // SDK Sandbox Map) must remain correct across a gateway restart.
    // The `dropCache` hook simulates that restart by clearing the
    // cache, then we exec on the SAME WorkingCopyId and expect the
    // adapter to recover the live handle from durable vendor state
    // (Daytona uses zuno.wc-id labels). Adapters with no cache to
    // drop (local-docker derives resource names from the WC id) skip
    // this test cleanly.
    it('16. WorkingCopyId remains usable after the adapter cache is dropped', async () => {
      if (ctx.dropCache === undefined) return;
      const id = await newWorkingCopy();
      await sandbox.writeFile(id, { path: 'persisted.txt', content: 'recovered\n' });
      await ctx.dropCache();
      const exec = await sandbox.exec(
        id,
        { command: 'cat persisted.txt' },
        new AbortController().signal,
      );
      expect(exec.isOk()).toBe(true);
      if (exec.isOk()) {
        expect(exec.value.exitCode).toBe(0);
        expect(exec.value.stdout).toContain('recovered');
      }
    });
  });
}
