# Publish Zuno as an embeddable SDK package (`@zuno/sdk`)

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md), [ARCHITECTURE.md](../ARCHITECTURE.md)

## What to build

Make Zuno consumable as a single, properly-versioned, npm-registry-published package — `@zuno/sdk` — that any Node-based product (Hono, Fastify, Express, Next.js route handlers, plain scripts) can `pnpm add` and embed in-process. The first consumer is Kepler (`/Users/arman/Development/somethings/kepler`); future "Kepler-likes" should follow the same pattern with **no shared workspace** and **no separate Zuno service deployment**.

Today every package under `packages/*` is `private: true`, version `0.0.0`, with `exports` pointing at raw `./src/index.ts`. Workspaces are the only consumption path. The agent loop already supports embedding (`createAgentLoop` accepts `systemPrompt`, `extraTools`, `builtinAllowList`, and ARCHITECTURE.md explicitly calls out "Embedded callers (e.g. Kepler authoring tasks)") — but the publishing mechanics, multi-tenant DB story, and high-level facade API are missing.

This slice does **not** change the agent loop's runtime behavior. It is a packaging + DX slice plus one architectural refactor (DB schema namespacing).

## Research-based implementation direction

### 1. Public surface — facade package, not collapsed monolith

Add a new package `packages/sdk` published as `@zuno/sdk`. It re-exports a curated public API and bundles the underlying packages as ordinary deps. The internal multi-package layout stays exactly as it is today; consumers just see one package.

`@zuno/sdk` exports:

- High-level facade — `createZuno(config)` returns a `ZunoClient` with `runTurn` / `streamChatTurn` / `subscribeEvents` / lifecycle helpers. This is the canonical small-surface entry point and what 95% of consumers should use.
- Sub-path exports for power users:
  - `@zuno/sdk/agent-loop` → `createAgentLoop`, types
  - `@zuno/sdk/storage` → `createPostgresStorage`, `Storage` interface, `runMigrations`
  - `@zuno/sdk/sandbox` → all three sandbox impls (direct-system, local-docker, daytona)
  - `@zuno/sdk/skills` → `createFsSkillRepository`
  - `@zuno/sdk/memory` → `createBuiltinMemory`
  - `@zuno/sdk/stream` → the AI-SDK UI message stream translator (see §3 below)

Use the `package.json` `exports` map for sub-paths so tree-shaking + types both work.

### 2. Publishing mechanics

Apply to every package on the public path (sdk + everything it depends on transitively):

- Flip `private: true` → `false`.
- Initial version `0.1.0`. Use changesets for everything thereafter.
- Add a `tsup` build per package emitting ESM + `.d.ts` to `dist/`. Standard config:
  ```ts
  // tsup.config.ts
  import { defineConfig } from "tsup";
  export default defineConfig({
    entry: ["src/index.ts"],
    format: ["esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    target: "node20"
  });
  ```
- Update `package.json` per public package:
  ```jsonc
  {
    "type": "module",
    "main": "./dist/index.js",
    "module": "./dist/index.js",
    "types": "./dist/index.d.ts",
    "exports": {
      ".": {
        "types": "./dist/index.d.ts",
        "import": "./dist/index.js"
      }
    },
    "files": ["dist", "README.md", "CHANGELOG.md"],
    "sideEffects": false,
    "scripts": {
      "build": "tsup",
      "prepublishOnly": "pnpm build"
    }
  }
  ```
- `workspace:*` deps don't need to be touched manually — `pnpm publish` rewrites them to the resolved version automatically.

Apps under `apps/*` (`api-gateway`, `chat-bot`, `cli`) stay `private: true`. They're internal Zuno deployment targets, not consumable.

### 3. Extract `ui-message-stream.ts` from `apps/api-gateway`

The translator at `apps/api-gateway/src/ui-message-stream.ts` is a pure function `translateEvent(AgentEvent) → UIMessageChunk[]` that's currently locked inside the gateway app. It must move to a publishable home so embedded consumers can pipe their own event streams through it without depending on the HTTP gateway.

- Create `packages/ai-sdk-stream/` (new package, name `@zuno/ai-sdk-stream`).
- Move `translateEvent`, `eventsToChunks`, `frameAsSse`, `streamUIMessageWire` into it.
- `apps/api-gateway/src/routes.ts` updates its import to use the new package.
- Re-export from `@zuno/sdk` under the `./stream` sub-path: `import { streamUIMessageWire } from "@zuno/sdk/stream"`.
- Move the existing tests (`ui-message-stream.test.ts`, the translator-related parts of `routes.test.ts`) along with the code.

### 4. Multi-tenant DB story (the only real refactor)

`@zuno/storage` currently assumes a dedicated database — schema is bare `public.*` tables. For embedded use, every consumer needs Zuno tables alongside their own without naming collisions. **Pick exactly one** of these two approaches and apply consistently:

- **(A) Postgres schema namespacing** — Zuno tables live in a configurable schema (default `zuno`). `createPostgresStorage({ connectionString, schema?: string })` accepts a schema name; migrations create the schema and all tables inside it; drizzle queries are schema-qualified. **Recommended** because it's transparent at the query layer and survives shared-DB scenarios cleanly.
- **(B) Table prefixing** — every Zuno table gets a configurable prefix (default `zuno_`). Simpler if the consumer's tooling fights schemas, but every query has to use the prefix.

Whichever you pick, ship migrations:

- Migration SQL files go inside `dist/migrations/` (publish-included via `files`).
- Storage exposes `runMigrations(db: Pool | DrizzleClient): Promise<void>` that consumers call once at boot. Idempotent.
- `pnpm --filter @zuno/storage db:generate` continues to author migrations against the dev DB; output is committed.

Document the migration model in `packages/storage/README.md` with a worked example for both "shared DB with `zuno` schema" and "dedicated Zuno DB".

### 5. Peer dependencies

Move these from `dependencies` → `peerDependencies` on every public package that imports them:

```jsonc
{
  "peerDependencies": {
    "ai": "^6.0.0",
    "drizzle-orm": "^0.30.0",
    "pg": "^8.11.0"
  },
  "peerDependenciesMeta": {
    "@ai-sdk/anthropic": { "optional": true },
    "@ai-sdk/google-vertex": { "optional": true },
    "@ai-sdk/openai": { "optional": true }
  }
}
```

Provider packages (`@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google-vertex`) are optional peers — consumers install only the providers they actually use.

This is critical for `ai`: two copies of `ai@6.x` in the same bundle silently break `UIMessage` type identity. Also matters for `drizzle-orm` (singleton client patterns).

### 6. The `createZuno()` facade

New file: `packages/sdk/src/index.ts`. Exports a single high-level factory plus types:

```ts
export interface ZunoConfig {
  database: { url: string; schema?: string }; // schema defaults to "zuno"
  // String → routes through Vercel AI Gateway (OIDC auth, failover, cost tracking).
  // LanguageModel → resolved provider instance for advanced consumers.
  model: string | LanguageModel;
  sandbox?:
    | { kind: "direct-system" }
    | { kind: "local-docker"; image?: string }
    | { kind: "daytona"; endpoint: string; apiKey: string };
  skills?: { kind: "filesystem"; rootDir: string } | { kind: "in-memory"; skills: Skill[] };
  memory?: { kind: "builtin" } | { kind: "custom"; provider: MemoryProvider };
  systemPrompt?: string;
  extraTools?: readonly Tool[];
  builtinAllowList?: readonly string[];
  observability?: ObservabilityConfig;
}

export interface ZunoClient {
  runTurn(input: RunTurnInput): Promise<Result<RunTurnOutput, TurnError>>;
  streamChatTurn(input: {
    sessionId: SessionId;
    message: { role: "user"; content: string } | UIMessage;
  }): ReadableStream<UIMessageChunk>;
  createSession(input: CreateSessionInput): Promise<Result<Session, StorageError>>;
  subscribeEvents(sessionId: SessionId, after?: number): AsyncIterable<EventRow>;
  shutdown(): Promise<void>;
}

export const createZuno = async (config: ZunoConfig): Promise<ZunoClient> => { /* … */ };
```

The implementation just wires up the underlying packages with sensible defaults. Power users who want explicit control still drop down to `import { createAgentLoop } from "@zuno/sdk/agent-loop"`.

### 7. Release tooling — `@changesets/cli`

```bash
pnpm add -Dw @changesets/cli
pnpm changeset init
```

Then add CI:

- `.github/workflows/release.yml` — on push to `main`, run `changesets/action@v1`. Either opens a "Version Packages" PR (when changesets are pending) or, on merge of that PR, runs `pnpm publish -r --access restricted` after `pnpm build` across all public packages.
- `.github/workflows/pr.yml` — on PR, run lint + typecheck + build + test for every package.

Contributor flow: on every meaningful change, run `pnpm changeset` to mark affected packages and bump levels.

### 8. Registry — GitHub Packages

Default to GitHub Packages under the `@zuno` org scope. Each public package's `publishConfig` points there:

```jsonc
{
  "publishConfig": {
    "access": "restricted",
    "registry": "https://npm.pkg.github.com"
  }
}
```

Consumers add to their `.npmrc`:

```
@zuno:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

If the org later wants public OSS or a separate npm private org, only the registry URL changes.

### 9. Documentation

- `packages/sdk/README.md` — canonical "embed Zuno" guide. Quick start (`pnpm add @zuno/sdk`), `createZuno()` config table, `streamChatTurn` example feeding `useChat` on the consumer side.
- Each public sub-package gets a brief README covering install + the surface it exposes, with a link back to the SDK for guided use.
- Top-level `README.md` gets an "Embedding" section above the existing service-deployment instructions.

## Acceptance criteria

- [ ] `packages/sdk` exists, published as `@zuno/sdk@0.1.0` to GitHub Packages (or chosen registry).
- [ ] `pnpm add @zuno/sdk ai drizzle-orm pg` in a fresh Node project, followed by:
  ```ts
  import { createZuno } from "@zuno/sdk";

  const zuno = await createZuno({
    database: { url: process.env.DATABASE_URL!, schema: "zuno" },
    // Plain string routes through the Vercel AI Gateway by default —
    // OIDC auth, failover, cost tracking. Consumers wanting a direct
    // provider SDK can pass the resolved LanguageModel instead.
    model: "openai/gpt-5.4",
    sandbox: { kind: "direct-system" }
  });
  ```
  …compiles, runs, and successfully completes one `runTurn` against a non-trivial prompt.
- [ ] `streamChatTurn(...)` returns a `ReadableStream<UIMessageChunk>` that round-trips cleanly through `readUIMessageStream` (the AI SDK consumer) with zero parse errors.
- [ ] `runMigrations(db)` applied to a fresh Postgres creates all Zuno tables under the configured schema (`zuno` by default) without colliding with existing `public.*` tables.
- [ ] Two consumers can be installed against the same Postgres database with different schema names (`zuno`, `zuno_app2`) and operate independently — verified by an integration test or scripted demo.
- [ ] `tsup` builds emit `dist/` for every public package; `prepublishOnly` enforces build-before-publish.
- [ ] `pnpm publish -r` (dry-run is fine for the test) reports the expected set of public packages with correct cross-dep version rewrites and no `workspace:` strings remaining.
- [ ] `ai`, `drizzle-orm`, `pg` are peer-dependencies; bundle inspection of the SDK shows zero copies bundled.
- [ ] `@zuno/ai-sdk-stream` exists as its own package and `apps/api-gateway` imports the translator from there (not from `apps/api-gateway/src/`).
- [ ] Apps under `apps/*` remain `private: true`; only library packages are published.
- [ ] `packages/sdk/README.md` exists with a working quick-start example and config reference.
- [ ] CI workflows: `pr.yml` runs lint+typecheck+build+test on every public package; `release.yml` opens Version PRs and publishes on merge.
- [ ] `packages/storage/README.md` documents both the schema-namespaced shared-DB pattern and the dedicated-DB pattern with copy-pasteable examples.

## Suggested implementation order

1. Land the schema-namespacing refactor in `@zuno/storage` first — it's the only architecturally risky change. Get it on `main` before anything else publishes.
2. Add `tsup` build + flip `private` flags for all public packages in one PR. Verify `pnpm build -r` succeeds and emitted `dist/` looks correct.
3. Extract `@zuno/ai-sdk-stream`. Update `apps/api-gateway` to depend on it. Tests stay green.
4. Build `packages/sdk` — the facade. Wire all underlying packages in. Write the SDK README with a working example.
5. Convert dependencies to peer deps. Verify no duplicate copies via `pnpm why ai` / `pnpm why drizzle-orm` from a fresh consumer project.
6. Add `@changesets/cli`. Create the first changeset that bumps everything to `0.1.0`.
7. Set up GitHub Packages registry + CI workflows. Publish `0.1.0` to a private/restricted scope.
8. Smoke-test against a fresh consumer project (a 50-line throwaway script). Lock the public API.

## Out of scope

- Changing how the agent loop runs (no behavioral changes).
- Open-sourcing — only the publishing mechanics. Choice of public-vs-restricted is a separate decision.
- Replacing the existing `apps/api-gateway` HTTP service. It stays for Slack/CLI/external consumers and continues to use the same internal packages.
- Deprecating `chat-bot-glue`. It still serves the Slack adapter and is unchanged.
- Kepler-side integration. That's a separate ticket on the Kepler repo (replace `packages/zuno-adapter` stub with a real `@zuno/sdk` consumer for the chat authoring slice 11a). The contract is: Zuno publishes `0.1.0`, Kepler installs it.
- Multi-region / managed-service offering. This slice produces a self-host SDK; SaaS shape is a future product decision.

## Blocked by

None — agent loop, storage interface, and stream translator already exist. This is packaging work on top.

## Should precede

- Any future "Kepler-like" consumer (Kepler 11a chat seam first).
- Any future Zuno open-source release.

## User stories addressed

Reference by parent PRD/TECH_SPEC sections:

- ARCHITECTURE.md "Embedded callers (e.g. Kepler authoring tasks)" — finally makes that statement true at the package level, not just at the API level.
- TECH_SPEC §0 conventions (typed boundaries, Result, branded IDs) — preserved through the new public surface.
