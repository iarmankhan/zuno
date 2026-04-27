import { Hono, type Context } from 'hono';
import { stream } from 'hono/streaming';
import { z } from 'zod';
import {
  authenticate,
  verifyInternalToken,
  type BetterAuthInstance,
  type Identity,
} from '@zuno/auth';
import {
  eventSequence,
  memoryEntryId as brandMemoryEntryId,
  orgId,
  sessionId as brandSessionId,
  userId,
  type SessionId,
} from '@zuno/shared';
import type { Sandbox, SandboxError } from '@zuno/sandbox/interface';
import type { Session, Storage } from '@zuno/storage/interface';
import type { SandboxEnvPolicy } from './compose.js';

// `.strict()` so any stray field — like the old `repoUrl` / `defaultBranch`
// from the walked-back design — fails closed with a clear error rather than
// silently being ignored.
const CreateRunRequest = z
  .object({
    prompt: z.string().min(1),
    iterationBudget: z.number().int().positive().max(5000).optional(),
  })
  .strict();

const PostMessageRequest = z.object({ content: z.string().min(1) });

interface AuthCfg {
  readonly devBypass: boolean;
  readonly internalToken: string;
  readonly betterAuth: BetterAuthInstance;
}

declare module 'hono' {
  interface ContextVariableMap {
    identity: Identity;
  }
}

async function requireAuth(c: Context, authCfg: AuthCfg): Promise<Identity | Response> {
  const header = c.req.header('authorization');
  const internal = c.req.header('x-zuno-internal-token');
  if (typeof internal === 'string' && internal.length > 0) {
    const r = verifyInternalToken(internal, { internalToken: authCfg.internalToken });
    if (r.isOk()) return r.value;
    return c.json({ error: r.error.kind, reason: 'reason' in r.error ? r.error.reason : '' }, 401);
  }
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return c.json({ error: 'invalid_token', reason: 'missing Bearer token' }, 401);
  }
  const token = header.slice('Bearer '.length);
  const r = await authenticate(token, {
    devBypass: authCfg.devBypass,
    betterAuth: authCfg.betterAuth,
  });
  if (r.isOk()) return r.value;
  return c.json({ error: r.error.kind, reason: 'reason' in r.error ? r.error.reason : '' }, 401);
}

export interface RouteDeps {
  readonly storage: Storage;
  readonly sandbox: Sandbox;
  readonly sandboxEnvPolicy: SandboxEnvPolicy;
  readonly authCfg: AuthCfg;
  /**
   * Source of host env values eligible for passthrough. Defaults to
   * `process.env`; overridable in tests so an integration suite can prove
   * unlisted host vars never reach the sandbox.
   */
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
}

const SetSecretRequest = z
  .object({
    name: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/, {
      message: 'name must be POSIX env-var-shaped (uppercase, leading letter, ≤64 chars)',
    }),
    value: z.string(),
  })
  .strict();

const RemoveSecretRequest = z
  .object({
    name: z.string().min(1),
  })
  .strict();

const PostOrgMemoryRequest = z
  .object({
    content: z.string().min(1).max(2000),
  })
  .strict();

export function buildRoutes(deps: RouteDeps): Hono {
  const app = new Hono();

  app.get('/healthz', (c) => c.json({ ok: true }));

  // Better Auth handles /api/auth/* — sign up / sign in / org create /
  // api-key issuance. Catch-all `on` to delegate every method to BA's
  // fetch-style handler.
  app.on(['GET', 'POST'], '/api/auth/*', (c) => deps.authCfg.betterAuth.handler(c.req.raw));

  app.post('/agent/runs', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;

    const body: unknown = await c.req.json().catch(() => null);
    const parsed = CreateRunRequest.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'invalid_input', reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') },
        400,
      );
    }

    // Service-account callers (api-key path) can create runs — that's the
    // chat-bot's whole reason for existing (#32). The session's actor
    // is derived from the bearer's identity; the gateway doesn't accept
    // an actor override in the body, so a misbehaving caller can't
    // impersonate someone else. orgId always comes from the identity.
    const sessionActor =
      auth.kind === 'user'
        ? { kind: 'user' as const, userId: auth.userId }
        : { kind: 'service_account' as const, serviceAccountId: auth.serviceAccountId };

    const created = await deps.storage.createSession({
      orgId: auth.orgId,
      actor: sessionActor,
      ...(parsed.data.iterationBudget !== undefined ? { iterationBudget: parsed.data.iterationBudget } : {}),
    });
    if (!created.isOk()) return c.json({ error: 'storage_failed', reason: JSON.stringify(created.error) }, 500);
    const session = created.value;

    const provisioned = await provisionForSession(deps, session);
    if (!provisioned.ok) {
      await deps.storage.updateSessionState(session.id, {
        kind: 'failed',
        reason: provisioned.detail,
      });
      await deps.storage.appendEvent({
        sessionId: session.id,
        event: {
          kind: 'agent.run.failed',
          payload: { reason: 'sandbox_unrecoverable', retryEligible: false },
        },
      });
      return c.json(
        { error: 'sandbox_unrecoverable', reason: provisioned.detail, sessionId: session.id },
        500,
      );
    }

    const appended = await deps.storage.appendMessage({
      sessionId: session.id,
      role: 'user',
      parts: [{ type: 'text', text: parsed.data.prompt }],
    });
    if (!appended.isOk()) return c.json({ error: 'storage_failed', reason: JSON.stringify(appended.error) }, 500);

    await deps.storage.updateSessionState(session.id, { kind: 'running' });

    const baseUrl = new URL(c.req.url);
    const runUrl = `${baseUrl.origin}/agent/runs/${session.id}`;
    const eventsUrl = `${baseUrl.origin}/agent/runs/${session.id}/events`;
    return c.json({ sessionId: session.id, runUrl, eventsUrl });
  });

  app.get('/agent/runs', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;
    if (auth.kind !== 'user') return c.json({ error: 'forbidden', reason: 'list requires user actor' }, 403);
    const limitRaw = c.req.query('limit');
    const limit = limitRaw !== undefined ? Number.parseInt(limitRaw, 10) : 25;
    const r = await deps.storage.listSessionsForUser(auth.userId, { limit });
    if (!r.isOk()) return c.json({ error: 'storage_failed', reason: JSON.stringify(r.error) }, 500);
    return c.json({
      runs: r.value.map((s) => ({
        id: s.id,
        state: s.state,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        endReason: s.endReason,
      })),
    });
  });

  app.get('/agent/runs/:id', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;
    const sid = brandSessionId(c.req.param('id'));
    const sess = await deps.storage.getSession(sid);
    if (!sess.isOk()) return c.json({ error: 'not_found' }, 404);
    const msgs = await deps.storage.getMessages(sid);
    return c.json({
      session: {
        id: sess.value.id,
        state: sess.value.state,
        startedAt: sess.value.startedAt,
        endedAt: sess.value.endedAt,
        endReason: sess.value.endReason,
      },
      messages: msgs.isOk() ? msgs.value : [],
    });
  });

  app.get('/agent/runs/:id/events', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;
    const sid = brandSessionId(c.req.param('id'));
    const afterRaw = c.req.query('after');
    const after =
      afterRaw !== undefined && afterRaw.length > 0
        ? eventSequence(Number.parseInt(afterRaw, 10))
        : undefined;

    return stream(c, async (s) => {
      c.header('Content-Type', 'text/event-stream');
      c.header('Cache-Control', 'no-cache');
      c.header('Connection', 'keep-alive');
      const iter = deps.storage.subscribeEvents(sid, after);
      for await (const row of iter) {
        const lines = [
          `id: ${String(row.sequence)}`,
          `event: ${row.event.kind}`,
          `data: ${JSON.stringify(row.event.payload)}`,
          '',
          '',
        ].join('\n');
        await s.write(lines);
      }
    });
  });

  app.post('/agent/runs/:id/messages', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;
    const sid = brandSessionId(c.req.param('id'));
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = PostMessageRequest.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'invalid_input', reason: parsed.error.issues.map((i) => i.message).join('; ') },
        400,
      );
    }
    const appended = await deps.storage.appendMessage({
      sessionId: sid,
      role: 'user',
      parts: [{ type: 'text', text: parsed.data.content }],
    });
    if (!appended.isOk()) return c.json({ error: 'storage_failed', reason: JSON.stringify(appended.error) }, 500);
    await deps.storage.updateSessionState(sid, { kind: 'running' });
    return c.json({ messageId: appended.value.id });
  });

  app.post('/agent/runs/:id/cancel', async (c) => {
    const auth = await requireAuth(c, deps.authCfg);
    if (auth instanceof Response) return auth;
    const sid = brandSessionId(c.req.param('id'));
    const r = await deps.storage.updateSessionState(sid, { kind: 'failed', reason: 'cancelled_by_user' });
    if (!r.isOk()) return c.json({ error: 'storage_failed', reason: JSON.stringify(r.error) }, 500);
    return c.json({ ok: true });
  });

  // Org-secrets admin endpoints. Every action requires a user actor with
  // `org_admin` role; service accounts (api-key path) are explicitly rejected
  // — secret rotation is a human concern. The org is taken from the
  // identity, never the request body, so a member with stale auth cannot
  // poke at another org's secrets.
  app.post('/api/secrets', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const body: unknown = await c.req.json().catch(() => null);
    const parsed = SetSecretRequest.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'invalid_input', reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') },
        400,
      );
    }
    const r = await deps.storage.setOrgSecret({
      orgId: guard.auth.orgId,
      name: parsed.data.name,
      value: parsed.data.value,
      createdBy: guard.auth.userId,
    });
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({ ok: true });
  });

  app.get('/api/secrets', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const r = await deps.storage.listOrgSecretNames(guard.auth.orgId);
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({ names: r.value });
  });

  app.delete('/api/secrets', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const body: unknown = await c.req.json().catch(() => null);
    const parsed = RemoveSecretRequest.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'invalid_input', reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') },
        400,
      );
    }
    const r = await deps.storage.removeOrgSecret(guard.auth.orgId, parsed.data.name);
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({ ok: true });
  });

  // Org-curated memory (Layer 2a, #30). Org-admin-only writes; the rendered
  // <memory-context> block in every session's system prompt picks these up
  // via the MemoryProvider's frozen-snapshot path. Read endpoint is also
  // admin-gated for now — exposing org-memory contents to non-admins is a
  // judgement call (the prompt block already does, indirectly), but the
  // structured list with audit fields is admin-only until product reviews.
  app.post('/memory/org', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const body: unknown = await c.req.json().catch(() => null);
    const parsed = PostOrgMemoryRequest.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: 'invalid_input', reason: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') },
        400,
      );
    }
    const r = await deps.storage.appendMemory({
      orgId: guard.auth.orgId,
      userId: null,
      content: parsed.data.content,
      source: 'admin',
      createdBy: guard.auth.userId,
    });
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({ id: r.value.id, charCount: r.value.charCount });
  });

  app.get('/memory/org', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const r = await deps.storage.listOrgMemory(guard.auth.orgId);
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({
      entries: r.value.map((e) => ({
        id: e.id,
        content: e.content,
        charCount: e.charCount,
        source: e.source,
        hitCount: e.hitCount,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
      })),
    });
  });

  app.delete('/memory/org/:id', async (c) => {
    const authResult = await requireAuth(c, deps.authCfg);
    if (authResult instanceof Response) return authResult;
    const guard = requireOrgAdmin(authResult);
    if (!guard.ok) return c.json(guard.body, guard.status);

    const r = await deps.storage.removeMemory(brandMemoryEntryId(c.req.param('id')));
    if (!r.isOk()) return storageErrorResponse(c, r.error);
    return c.json({ ok: true });
  });

  app.post('/internal/cron/tick', async (c) => {
    const internal = c.req.header('x-zuno-internal-token');
    const r = verifyInternalToken(internal ?? null, { internalToken: deps.authCfg.internalToken });
    if (!r.isOk()) return c.json({ error: r.error.kind }, 401);
    return c.json({ ok: true, message: 'cron tick — schedule polling lands in M2' });
  });

  // Helpers used by tests so they can construct typed branded ids without
  // duplicating the helper imports in test files.
  void orgId;
  void userId;

  return app;
}

type ProvisionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly detail: string };

/**
 * Provision an empty working copy for a session.
 *
 * The workspace is keyed `(orgId, sandboxKind)` — one record per org per
 * sandbox vendor, reused across sessions. The working copy is fresh per
 * session: a container running the base image with `/workspace` empty.
 * Cloning is the agent's job via `bash`. Credentials reach the container
 * via `env`, sourced from a strict allowlist (`SANDBOX_ENV_PASSTHROUGH`)
 * merged with org_secrets — DB values win on collision.
 */
async function provisionForSession(deps: RouteDeps, session: Session): Promise<ProvisionResult> {
  const sandboxKind = 'local-docker';

  const provisioned = await deps.sandbox.provisionWorkspace({});
  if (!provisioned.isOk()) {
    return { ok: false, detail: sandboxFailureDetail('provisionWorkspace', provisioned.error) };
  }

  const upsert = await deps.storage.upsertWorkspace({
    orgId: session.orgId,
    sandboxKind,
    sandboxRef: provisioned.value.sandboxRef,
    baseSnapshot: provisioned.value.baseSnapshot,
    status: 'ready',
  });
  if (!upsert.isOk()) {
    return { ok: false, detail: `storage.upsertWorkspace failed: ${JSON.stringify(upsert.error)}` };
  }

  const envResult = await buildSandboxEnv(deps, session);
  if (!envResult.ok) return { ok: false, detail: envResult.detail };

  const wcSandbox = await deps.sandbox.createWorkingCopy({
    workspaceId: upsert.value.id,
    sessionId: session.id,
    fromSnapshot: provisioned.value.baseSnapshot,
    branchName: deriveBranchName(session.id),
    env: envResult.env,
  });
  if (!wcSandbox.isOk()) {
    return { ok: false, detail: sandboxFailureDetail('createWorkingCopy', wcSandbox.error) };
  }

  const wcRow = await deps.storage.createWorkingCopy({
    workspaceId: upsert.value.id,
    sessionId: session.id,
    sandboxRef: wcSandbox.value.sandboxRef,
    branchName: deriveBranchName(session.id),
  });
  if (!wcRow.isOk()) {
    return { ok: false, detail: `storage.createWorkingCopy failed: ${JSON.stringify(wcRow.error)}` };
  }

  const linked = await deps.storage.setSessionWorkspace(
    session.id,
    upsert.value.id,
    wcRow.value.id,
  );
  if (!linked.isOk()) {
    return { ok: false, detail: `storage.setSessionWorkspace failed: ${JSON.stringify(linked.error)}` };
  }

  return { ok: true };
}

function sandboxFailureDetail(method: string, e: SandboxError): string {
  return `sandbox.${method} failed: ${e.kind}${'reason' in e ? `: ${e.reason}` : ''}`;
}

function deriveBranchName(sid: SessionId): string {
  return `agent/zuno-${String(sid).slice(0, 8)}`;
}

type EnvBuildResult =
  | { readonly ok: true; readonly env: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly detail: string };

/**
 * Compose the env map handed to `sandbox.createWorkingCopy`.
 *
 * STRICT ALLOWLIST — `SANDBOX_ENV_PASSTHROUGH` lists the host vars eligible
 * to forward; nothing outside that list is ever copied. This is what keeps
 * gateway secrets (DATABASE_URL / BETTER_AUTH_SECRET / MODEL_API_KEY) from
 * leaking into the agent's container.
 *
 * Org secrets win on collision: `{ ...passthrough, ...orgSecrets }`. If the
 * encryption key isn't configured (`ZUNO_SECRET_ENCRYPTION_KEY` unset),
 * `getOrgSecrets` returns `unavailable`; we fail-open with passthrough-only
 * since the host operator chose not to enable secrets.
 */
async function buildSandboxEnv(deps: RouteDeps, session: Session): Promise<EnvBuildResult> {
  const hostEnv = deps.hostEnv ?? process.env;
  const passthrough: Record<string, string> = {};
  for (const name of deps.sandboxEnvPolicy.passthroughNames) {
    const value = hostEnv[name];
    if (typeof value === 'string') passthrough[name] = value;
  }

  const secretsResult = await deps.storage.getOrgSecrets(session.orgId);
  if (!secretsResult.isOk()) {
    if (secretsResult.error.kind === 'unavailable') {
      // Encryption key not configured — fail-open with passthrough only.
      return { ok: true, env: passthrough };
    }
    return {
      ok: false,
      detail: `storage.getOrgSecrets failed: ${JSON.stringify(secretsResult.error)}`,
    };
  }

  return { ok: true, env: { ...passthrough, ...secretsResult.value } };
}

interface AdminGuardError {
  readonly ok: false;
  readonly status: 401 | 403;
  readonly body: { readonly error: string; readonly reason: string };
}

type AdminGuardResult =
  | { readonly ok: true; readonly auth: Extract<Identity, { kind: 'user' }> }
  | AdminGuardError;

function requireOrgAdmin(auth: Identity): AdminGuardResult {
  if (auth.kind !== 'user') {
    return {
      ok: false,
      status: 403,
      body: { error: 'forbidden', reason: 'org_secrets requires a user actor' },
    };
  }
  if (auth.role !== 'org_admin') {
    return {
      ok: false,
      status: 403,
      body: { error: 'forbidden', reason: 'org_admin role required' },
    };
  }
  return { ok: true, auth };
}

function storageErrorResponse(c: Context, e: { readonly kind: string }): Response {
  switch (e.kind) {
    case 'not_found':
      return c.json({ error: 'not_found', reason: JSON.stringify(e) }, 404);
    case 'invariant_violation':
      return c.json({ error: 'invalid_input', reason: JSON.stringify(e) }, 400);
    case 'unavailable':
      return c.json({ error: 'unavailable', reason: JSON.stringify(e) }, 503);
    case 'conflict':
      return c.json({ error: 'conflict', reason: JSON.stringify(e) }, 409);
    default:
      return c.json({ error: 'storage_failed', reason: JSON.stringify(e) }, 500);
  }
}
