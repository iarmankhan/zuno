# Zuno — Session Handoff

**Purpose:** This document gets a fresh AI session up to speed on the Zuno project quickly. Read this first; it links to everything else and codifies the conventions a new session needs to follow.

**Last updated:** 2026-04-25 (post-tech-spec grill, plugin surface trimmed to four).

---

## TL;DR

**What Zuno is:** Open-source (MIT), team-grade coding agent platform. Multi-tenant B2B SaaS with self-hostable mode. One agent per customer org, multiple users, persistent two-layer memory, sub-agents, hours-long tasks, Slack/Web/CLI surfaces. Replaces a previous internal attempt that became unmaintainable from accumulated hardcoded integrations.

**State right now:**
- All major architecture decisions made (17 of them, listed below).
- PRD written at `./PRD.md`.
- Tech spec drafted at `./TECH_SPEC.md` (v0.1, post-grill).
- Plugin surface trimmed from "seven primitives" to **four plugin interfaces** + two concrete modules — see *Engineering quality bar* below.
- M1 scaffolding is the active deliverable.
- No application code yet; only docs + workspace tooling once scaffolding lands.
- Working directory: `/Users/arman/Development/somethings/zuno`.

**Who Arman is:** Engineer at Somethings (healthcare). Somethings is the launch customer but the platform is org-agnostic. Arman's coding standards are strict (no `any`/`as`, full TS strict mode, production-grade always). His previous similar attempt failed from harness bloat — preventing that recurrence is a primary design driver.

---

## Read order (do this before doing anything else)

1. **`./PRD.md`** — full product scope, user stories, decisions, out-of-scope. The authoritative artifact.
2. **`/Users/arman/Downloads/agent-platform-context.md`** — original design discussion that seeded this work. Treat as input, not as finalized spec; many things have evolved.
3. **This document** — the codified-conventions layer that keeps your grilling style and engineering judgment aligned with what was already established.
4. **Auto-memory** at `/Users/arman/.claude/projects/-Users-arman-Development-somethings/memory/` if you're in that working directory. Particularly:
   - `project_agent_platform.md` — full decision log with rationale
   - `feedback_one_question_at_a_time.md` — grill-me style
   - `feedback_grill_focus.md` — architecture before business
   - `feedback_no_v15_punts.md` — concrete milestones, not "v1.5 maybe"
   - `feedback_no_any.md` — TypeScript strictness
   - `user_arman.md`, `project_third_party_baa.md`

If you're starting in a different working directory, the auto-memory at that path won't load. This handoff doc is then the source of truth — it intentionally duplicates the load-bearing parts.

---

## Strategic positioning (do not relitigate)

- **NOT a Somethings-internal tool.** A product that may be sold/deployed to other orgs. Somethings is launch customer only.
- **Fully open-source.** MIT. Self-hosters can run the entire platform with no paid SaaS dependencies.
- **Acceptable:** free tiers of SaaS as optional managed paths.
- **Not acceptable:** paid SaaS as a hard dependency in any core flow (auth, scheduling, sandbox, observability, billing, model routing).
- **Healthcare-grade** (PHI in scope) for customers who need it; per-customer compliance posture in the platform DB.
- **Three deployment modes** must work from day 1: hosted SaaS, dedicated cloud per customer, fully self-hosted.

---

## Engineering quality bar (non-negotiable)

This is the single most important section because the previous project failed on this dimension.

**The failure mode to prevent:** functionality added by accumulating hardcoded integrations directly in the harness, leading to unmaintainability for both humans and AI. Hermes's `run_agent.py` at 12,880 LOC and `error_classifier.py` at 37,905 LOC and `context_compressor.py` at 59,546 LOC are concrete examples. We do not reproduce this.

**Hard rules:**

- **TypeScript strict mode** plus `noUncheckedIndexedAccess` plus `exactOptionalPropertyTypes`.
- **NO `any`. NO `as` casts.** No `// @ts-ignore` / `// @ts-expect-error` without an explicit comment justifying why. Use type guards and Zod parsing instead.
- **NOT using Effect (effect-ts).** Decision is final; reasoning: open-source contributor velocity, AI maintainability (LLMs have far more idiomatic TS in training data than Effect), stack idiom alignment with Vercel AI SDK / Chat SDK / Better Auth / Langfuse, and the previous failure being architectural not type-unsafe.
- **Hard public API surface for the harness — four plugin interfaces.** `Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`. Each constructor-injected; each has a conformance test suite. `@zuno/auth` and `@zuno/observability` ship as concrete modules (no plugin interface; ≥2 real impls weren't justified through M4). Vercel AI SDK is used directly — no `ModelProvider` wrapper. Event persistence/replay are methods on `Storage`; SSE delivery is a helper inside `apps/api-gateway`. Universal type contracts (`Tool`, `Skill`, `AgentEvent`, `ChatMessage`) live in `@zuno/shared` and are importable everywhere. Agent loop imports only `@zuno/shared` and plugin *interfaces*. ESLint boundaries plugin enforces at CI.
- **LOC budget on harness files.** Agent loop file ≤ 500 LOC. Total `@zuno/agent-loop` package ≤ 2000 LOC. CI fails on overshoot. This is the load-bearing guard.
- **CONTRIBUTING.md rule:** before adding to the harness, justify why it can't be a skill (markdown) or a plugin (typed interface implementation in a separate package). Code review enforces.
- **ESLint base:** `@vercel/style-guide`. Layer on top: `typescript-eslint/strict-type-checked`, custom rules (`no-explicit-any`, `no-as-cast`, `consistent-type-imports`), `eslint-plugin-boundaries`.
- **Zod for ALL boundary validation:** HTTP, DB row → domain object, LLM output, webhook payloads. No untyped JSON parsing.
- **Discriminated unions over strings** for status, policy, event types.
- **`Result<T, E>` for fallible operations** via `neverthrow` or hand-rolled. Throw only for programmer errors and truly exceptional cases.
- **Tests at the boundary, not at the implementation level.** A test should fail when the user-visible contract changes, not when an internal helper is renamed.
- **Plugin conformance suites.** Each interface (`Sandbox`, `Storage`, etc.) ships a standard test suite that all implementations must pass.
- **CI gates:** type-check, lint (including boundary lint), test, LOC budget for harness files.
- **Serverless-portable from day 1** even though we're not deploying serverless yet. No long-running workers in the harness; no filesystem assumptions; stateless agent loop. Each turn maps to one function invocation: load → run one turn → persist → enqueue resume.

---

## The 17 architecture decisions

Each is locked. Don't re-litigate without strong new evidence. Full context for each lives in `project_agent_platform.md` if accessible.

1. **Camp B durability.** Stateless agent + durable artifacts (session messages, plan.md, git, sandbox snapshot). NOT checkpoint-and-replay. Aligns with Claude Code, Devin, Cursor, Hermes. Rejects Inngest/Temporal "every LLM call and every tool call as step.run" as framework creep.

2. **No Inngest in v1.** Postgres `sessions` + `messages` + `tasks` + `events` tables + worker with heartbeat reaper. Adopt durable execution engine later if scheduling needs grow.

3. **Hermes Agent (NousResearch) is a primary reference architecture** alongside Claude Code, Devin, Cursor, pi-coding-agent. Take the patterns; reject the bloat.

4. **Sub-agents — Hermes' `delegate_task` model with durable infra delta.** ONE primitive (`delegate_task`). Model decides when to spawn. Children get fresh conversation, own task_id, restricted toolset. Return contract: `{status, artifact_path, one_line_note}` (NOT a summary string). Children blocked tools: `delegate_task` (no recursive default), `clarify`, `memory` writes, `send_message`. Caps: depth=1, concurrency=3. Children are durable rows in `tasks` table (not in-process threads). Yielding pattern: parent worker released on `delegate_task`, re-enqueued when children terminal.

5. **Workspace model.** Persistent base per `(org, repo)`. Each agent run gets its own snapshot/worktree off the base. Children of one parent share parent's working copy. Optional `isolated=true` for clean-room children. NEVER share live state across different agent runs.

6. **Memory — two layers, Devin-curated.**
   - Layer 1 (user prefs, v1): Letta/Hermes-pattern. Always-in-context user_memory block scoped `(org_id, user_id)`, char-bounded, frozen-snapshot at session start. Single `memory` tool: `add | replace | remove | read | target=user|org`. Threat scanning at write. Context fencing on prefetch.
   - Layer 2a (org curated, v1): admin-written entries plus drafts promoted from 2b. Always-loaded.
   - Layer 2b (org agent-drafted, M3): drafts queue. Org admins review weekly. Promote good drafts → 2a.
   - Layer 2c (graph memory): deferred, M4+.
   - Layer 2d (episodic recall): M3+ as plugin.
   - Storage: Postgres rows scoped by `(org_id, user_id)`, NOT files. Rendered to markdown blocks at session start.
   - We do NOT promise autonomous self-improvement. Research is clear it doesn't work without curation.

7. **Skill loading — categorized progressive disclosure, no RAG, no auto-trigger.** Folders with `SKILL.md` (agentskills.io spec). Multi-location discovery: `org-active-skills/` > `user-skills/{user_id}/` > `repo-skills/.zuno/skills/`. `/skill:name` slash command escape hatch. `disable-model-invocation: true` flag for sensitive skills. Prompt-injection scanning on load. NO RAG, NO lexical auto-trigger.

8. **API/events contract — async with typed event stream.** `POST /agent/runs` returns `{session_id, run_url}` immediately. Append-only `events` table with monotonic `sequence`. SSE for streaming. Reconnect via `?after=N`. Single source of truth feeding all UI surfaces.

9. **UI surfaces — Vercel Chat SDK + AI Elements + CLI.**
   - Chat SDK for chat platforms (Slack/Teams/Discord/Telegram/Linear). State adapter: `createPostgresState`. Joined to agent sessions via `chat_thread_session_map`.
   - Web app: AI Elements + AI SDK UI for dashboard, run timeline, plan view, drafts review.
   - CLI: thin wrapper over REST + SSE.
   - v1 surfaces: Slack + Web + CLI. Other Chat SDK platforms = adapter swap.

10. **Failure handling — agent sees what it can act on; harness silently handles infra.** Tool/skill errors → returned to model. LLM API failures → ~5-reason classifier + jittered backoff (50-100 LOC, NOT 37k like Hermes). Sandbox failures → snapshot rollback. Worker crash → Camp B reaper. Runaway → iteration + token budget + grace turn.

11. **Scheduling — host platform owns the tick; harness owns the schedule store.** No internal scheduler worker. Harness exposes `POST /agent/runs` only. Host platform's cron primitive (Vercel Cron / EventBridge / Cloudflare Cron Triggers / self-hosted Postgres-cron) calls back. `schedules` table in platform DB. **Service-account-only identity.** Walked back from "internal scheduler service" because it broke serverless portability.

12. **Inbound webhooks — same identity model as schedules** (service-account, output destination required, auto-pause on fails). Deferred to M3.

13. **Approval flows — DEFERRED to M3.** Sandbox isolation is the v1 safety boundary.

14. **MCP support — as skill, not harness primitive.** `mcp-runner` skill manages MCP server lifecycle.

15. **Multimodal input — v1.** Slack screenshots, PDFs, design mockups. Vercel AI SDK supports natively.

16. **Auth — Better Auth (MIT, in-process with Hono).** Plugins: organization, sso, api-key. Repo permissions delegated to GitHub App. Service accounts platform-owned. Documented federation path (Authentik/Zitadel via OIDC) for customers needing stronger SAML/SCIM. Walked back from WorkOS because of paid SSO.

17. **Cost — tracking via Langfuse in v1, enforcement deferred to v2.** Langfuse already in stack for observability does the heavy lifting. Per-task safety guards (iteration + token budget) in v1. Org-level budget enforcement in v2.

---

## Reference architectures (what to take, what to avoid)

When designing or coding any new piece, check these first:

**Claude Code (Anthropic)** — primary reference for thin-harness philosophy, skill-as-folder pattern, slash command escape hatches, frozen-snapshot memory injection. Use freely.

**Devin / Cognition AI** — primary reference for service-account scheduling, Playbook curation model (Layer 2b), GitHub App identity, multi-hour task patterns. Use freely.

**Cursor background agents** — primary reference for sandbox lifecycle, parallel children UX, service account model. Use freely.

**Hermes Agent (NousResearch, https://github.com/nousresearch/hermes-agent)** — pattern reference for: SQLite/Postgres session DB, `parent_session_id` chains for compaction, frozen-snapshot memory, `_INJECTION_PATTERNS` threat scanning, `delegate_task` shape, MemoryProvider plugin pattern, jittered backoff retry, error classifier taxonomy. **CAUTION:** Hermes' implementation is bloated (run_agent.py 12,880 LOC, error_classifier.py 37,905 LOC, context_compressor.py 59,546 LOC). Take the patterns; build the small version.

**pi-coding-agent (Mario Zechner)** — pattern reference for: agentskills.io standard implementation, `disable-model-invocation` frontmatter flag, multi-location skill discovery with priority. The previous failure case to study.

**Letta (formerly MemGPT)** — pattern reference for memory_blocks shape (always-in-context editable regions). Don't import the framework.

**Honcho (Plastic Labs)** — pattern reference for user modeling. Optional plugin slot in M3+.

**Graphiti (Zep)** — pattern reference for bi-temporal knowledge graphs. Deferred to v2.

---

## Decisions that were walked back during the grill (don't bring them back)

These were considered, then rejected with reasons. If a fresh session is tempted to recommend them again, re-read this section first.

- **WorkOS as auth provider** — rejected. Enterprise SSO is paid; conflicts with full-open-source goal.
- **Internal scheduler service worker** — rejected. Breaks serverless portability. Host platform's cron is the answer.
- **Custom usage_events + pricing_tables + cost dashboards** — rejected. Langfuse already does this; we build only the budget enforcement helper.
- **WHO can author org skills directly (auth boundary)** — explicitly deferred as a governance question, not architectural.
- **Effect (effect-ts) for the harness** — rejected. Reasoning above.
- **Inngest in v1** — rejected. Camp B + Postgres job table suffices. Add later if scheduling needs grow.
- **Per-LLM-call and per-tool-call as Inngest step.run boundaries** — rejected. Camp B doesn't need it.
- **Auto-promotion of agent-drafted skills** — rejected. Research is clear: needs human curation.
- **MCP as harness primitive** — rejected. Skill instead.
- **Token-level budget enforcement at v1** — rejected. Tracking yes, enforcement deferred to v2.
- **Concurrent session limits per user** — rejected. Sandbox cost is natural limiter.
- **Mastra, LangGraph, PydanticAI, or any agent framework** — rejected (anti-goals from original doc).

---

## What's next

**Immediate next deliverable: M1 scaffolding.** Tech spec (`TECH_SPEC.md`) is drafted; PRD/HANDOFF/spec are consistent on the 4-plugin shape. M1 scaffolding lays down:
- Workspace root: `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`.
- ESLint flat config with `@vercel/style-guide` + `typescript-eslint/strict-type-checked` + `eslint-plugin-boundaries` + custom `@zuno/boundary-rules` plugin (incl. `no-cross-plugin-impl-import` and `only-memory-plugin-registers-tools`).
- LOC budget script (`tools/loc-budget.ts`) wired into CI.
- GitHub Actions CI workflow: typecheck → lint → loc-budget → test.
- Empty-but-typed package directories per the spec's M1 file tree (with `@zuno/event-stream` and `@zuno/model-provider` removed).
- `infra/docker-compose.yml` for Postgres + Langfuse local dev.
- `LICENSE` (MIT), `README.md`, `CONTRIBUTING.md`, `ARCHITECTURE.md`.

Locked decisions from the post-spec grill (don't relitigate):
- **Worker mode for M1: container** (long-running Node process polls `tasks`). Serverless-portable design preserved; serverless deployment deferred to M2 if a customer needs it.
- **Migrations: drizzle-kit.** Schema-first, TS-native; matches typing posture.
- **MemoryProvider is the only plugin allowed to register tools** (the `memory` tool). Custom ESLint rule `only-memory-plugin-registers-tools` enforces.
- **Better Auth `sso` plugin is OIDC-only.** SAML/SCIM customers federate via Authentik or Zitadel.
- **`dispatch-plan` skill is M2, not M1.** M1 ships with `git`, `npm`, `journal-this`, `memory` only — sub-agents land in M2.

**Provider selection (separate from tech spec):**
- Sandbox provider (Daytona vs Sprites vs self-hosted Firecracker) — gated on per-customer BAA review and self-hostability
- Primary model provider (Anthropic direct vs Bedrock vs Vercel AI Gateway) — gated on per-customer BAA review and the open-source-self-hosters constraint
- Both are procurement-phase decisions, not architecture. The platform supports any sandbox via the `Sandbox` plugin interface; model provider is configured via the Vercel AI SDK directly (provider package + env vars), no Zuno-defined wrapper. Choosing defaults is a separate phase.

**Milestones (preview — to be fleshed out in tech spec):**
- **M1 — Tracer bullet (3-4 weeks):** end-to-end CLI flow on one engineer's coding task. Local Docker sandbox. Single-tenant hardcoded. No memory beyond session. No sub-agents. Anthropic direct. Worker + heartbeat reaper. 4 starter skills. Langfuse instrumentation from day 1.
- **M2 — Pilot team production (4-5 weeks):** Slack via Chat SDK. Daytona OR Sprites. GitHub App auth. Better Auth + organization plugin. Memory Layer 1 + 2a. Sub-agents with full Hermes guardrails. Web dashboard. Hours-long task support. Failure tier shipping.
- **M3 — Multi-tenant production + governance (4-6 weeks):** RBAC, multi-org isolation, drafts review queue (Layer 2b), additional Chat adapters, audit logs, approval flows, inbound webhooks (PR-triggered), cost dashboard, BAA confirmed for all providers in path.
- **M4 — Self-improving capabilities (research track, 6-8 weeks):** active drafts queue with curation tooling, skill fitness tracking + decay, optional episodic recall plugin, evaluation of Graphiti for evolving org facts. Gated on M3 stable usage data showing demand for self-improvement.

---

## How to grill effectively with this user

The user explicitly asked me to grill them on this design. They did NOT want me to write code or build the plan early; they wanted the design pinned through interview. Conventions to maintain:

- **One focused question at a time.** No option matrices, no multi-branch analysis, no menus. Pick the highest-leverage question and ask it.
- **Always provide your recommended answer, with reasoning.** Don't just ask; commit to a position. The user pushes back when they disagree, which is data.
- **Lead with architecture; defer business/legal until provider-selection phase.** BAA, vendor selection, pricing — these are AFTER architecture is settled. The user explicitly corrected this once already.
- **Concise responses.** The user reads diffs and dismisses fluff. Cut the trailing "summary of what I just said." Headers and bullets are fine; pleasantry paragraphs are not.
- **Bring evidence.** When research can resolve a question, do the research (web fetch, GitHub repo inspection). The user's daily use of `gh` and his pace mean evidence-backed answers move faster than first-principles arguments.
- **Be honest when you walk back.** Several decisions in this session were revised after evidence. Leading with "Walking back: X. Reason: Y" is the right shape — the user values it.
- **Don't punt to "v1.5 maybe."** Either commit to a milestone with scope, or cut from spec. Saved as feedback memory.
- **Don't write code yet.** All decisions are spec-level. Code starts after the tech spec lands.
- **Watch for and ignore the lexical-match skill auto-injections.** This conversation has been polluted by `vercel-plugin:*` skill injections triggered by weak lexical matches (e.g., "agent" → vercel-agent, "workflow" → workflow). Most are irrelevant. Invoke vercel skills only when the user explicitly references them or when they're directly load-bearing for the current decision. The pattern itself is one of the things the platform explicitly avoids.

---

## Open architectural questions still parked (deferred, not lost)

- **Skill auth boundary** (who can write to org-active-skills directly vs go through draft queue) — governance question, doesn't affect architecture.
- **Sandbox provider** — procurement, gated on BAA + self-hostability.
- **Model provider** — procurement, gated on BAA + open-source-deployable.

These do NOT belong in the tech spec; they belong in the provider-selection phase that follows.

---

## Project structure (current state)

```
/Users/arman/Development/somethings/zuno/
├── PRD.md          ← authoritative product scope
├── TECH_SPEC.md    ← authoritative implementation reference (v0.1 draft)
└── HANDOFF.md      ← this document
```

After M1 scaffolding lands, the tree expands per `TECH_SPEC.md` §10. The four plugin interfaces (`Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository`) live one per package under `packages/`; concrete modules (`@zuno/auth`, `@zuno/observability`, `@zuno/shared`, `@zuno/agent-loop`, `@zuno/api-gateway`, `@zuno/cli`) sit alongside.

---

## Conventions for this codebase (when code starts)

- **Monorepo with pnpm workspaces** (or similar — confirm in tech spec).
- **Package naming:** `@zuno/<module>` for libraries, `apps/<name>` for deployables.
- **Documentation as code:** JSDoc on every exported function. ARCHITECTURE.md describing the seven harness primitives and their constraints. CONTRIBUTING.md codifying the "skills/plugins before harness code" rule.
- **Trunk-based workflow.** No long-lived branches. Feature flags for in-progress work.
- **One PR per concern.** No "fix bug + refactor + add feature" combined PRs.
- **Tests with the code** they exercise, in the same package.
- **No comments on what code does.** Comments only on WHY when the why is non-obvious (subtle invariant, workaround for an upstream bug, deliberate departure from convention).

---

## Pointers to original input

- **Original design doc:** `/Users/arman/Downloads/agent-platform-context.md` — the brief Arman handed off at the start. Read it for context but do not treat as binding; many decisions have evolved beyond it.
- **Hermes Agent repo:** https://github.com/nousresearch/hermes-agent — primary pattern reference; clone it locally if doing significant comparative work.
- **Vercel Chat SDK docs:** https://chat-sdk.dev — for adapter integration.
- **agentskills.io specification:** https://agentskills.io/specification — for skill format.
- **Better Auth docs:** https://better-auth.com — for auth integration.
- **Langfuse self-hosting:** https://langfuse.com/self-hosting — for observability.

---

## When you're done with the next phase

After the tech spec is written and approved, this HANDOFF.md should get a brief update at the top with the new state and a pointer to the tech spec. Keep this document trimmed to "what a fresh session needs to know" — don't let it accrete history.
