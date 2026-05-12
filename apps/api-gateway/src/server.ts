import { serve } from '@hono/node-server';
import { compose } from './compose.js';
import { loadEnv } from './env.js';
import { buildRoutes } from './routes.js';
import { runLifecycleJanitor, startWorker } from './worker.js';

const env = loadEnv();
const composed = compose(env);
const app = buildRoutes({
  storage: composed.storage,
  sandbox: composed.sandbox,
  sandboxEnvPolicy: composed.sandboxEnvPolicy,
  authCfg: composed.authConfig,
  runLifecycleJanitor: async () => {
    await runLifecycleJanitor(
      { storage: composed.storage, sandbox: composed.sandbox },
      {
        idleTimeoutMs: env.WORKSPACE_IDLE_TIMEOUT_MS,
        archiveTimeoutMs: env.WORKSPACE_ARCHIVE_TIMEOUT_MS,
        destroyTimeoutMs: env.WORKSPACE_DESTROY_TIMEOUT_MS,
      },
    );
  },
});
const worker = startWorker(
  composed.storage,
  composed.agentLoop,
  {
    workspaceIdleTimeoutMs: env.WORKSPACE_IDLE_TIMEOUT_MS,
    workspaceArchiveTimeoutMs: env.WORKSPACE_ARCHIVE_TIMEOUT_MS,
    workspaceDestroyTimeoutMs: env.WORKSPACE_DESTROY_TIMEOUT_MS,
  },
  composed.sandbox,
);

const port = env.PORT;
const server = serve({ fetch: app.fetch, port });
console.warn(`zuno api-gateway listening on :${String(port)}`);

const shutdown = async (sig: string): Promise<void> => {
  console.warn(`zuno api-gateway received ${sig}; shutting down…`);
  await worker.stop();
  server.close();
  await composed.storage.close();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
