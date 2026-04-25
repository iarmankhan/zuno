# Zuno — Product Requirements Document

**Status:** Draft v0.1
**Date:** 2026-04-25
**Owner:** Arman Khan
**Launch customer:** Somethings
**Distribution:** Open-source (MIT) + commercial SaaS

---

## Problem Statement

Engineering and operations teams in mid-sized organizations want a coding-capable AI agent that works the way a human colleague does: it knows the codebase, remembers what each person prefers, accumulates institutional knowledge over time, can be reached on Slack or in a dashboard, and can grind on a multi-hour task overnight without supervision. Today they have three unsatisfying choices:

1. **Per-developer IDE assistants** (Copilot, Cursor) — fast but ephemeral. They don't share learnings across the team, can't run unattended, and don't remember what was done last week.
2. **Hosted "agent" products** (Devin, Cursor Background Agents) — capable but closed, expensive, and unsuitable for organizations with regulated data (e.g., healthcare PHI under BAA) because the platform itself is not auditable or self-hostable.
3. **Build-your-own** on a framework like Mastra, LangGraph, or pi-coding-agent — every team that has tried this hits the same wall: the harness accumulates hardcoded integrations until it becomes unmaintainable. The previous Somethings attempt failed for exactly this reason.

The root cause across all three is the same: **the AI agent is being treated as either a developer tool or a finished product, when what teams actually need is a maintainable platform that they (and their AI) can extend safely.**

The user's pain — concretely:

- "I worked through this with Devin yesterday, but today it has no idea what we discussed."
- "I want to schedule a nightly security review, but every product makes it personal to my login — when I leave the company my schedules break."
- "We can't use this product because they don't sign BAAs and our codebase has PHI in test fixtures."
- "Our last agent project worked for the first three integrations, then we couldn't add a fourth without breaking the harness."
- "The agent could probably write a custom integration for our internal tool, but the platform makes me deploy code to do that — there's no path for natural-language extension."

## Solution

Zuno is an open-source coding agent platform that any organization can deploy (hosted SaaS or self-hosted) and extend without writing platform code. The user-visible promise:

- **One logical agent per organization.** Multiple humans in the org talk to "their agent" from Slack, the web dashboard, or a CLI. The agent maintains per-user preferences (Layer 1 memory) and shared org knowledge (Layer 2 curated memory) that compounds across people.
- **Skills, not integrations.** New capabilities — connect to Linear, query Datadog, run a custom internal CLI — are added as markdown files, not by deploying code. Power users author skills; org admins promote them. The platform itself never gains a Datadog-shaped module.
- **Hours-long tasks are first-class.** "Audit our auth code, fix every issue you find, open one PR per fix" is a Monday-morning ask, not a roadmap item. The agent runs, yields when waiting on sub-agents, resumes after worker crashes, and reports back when done — through whatever channel you configured.
- **Sub-agents are a primitive, not a feature.** When the agent decides a task fans out, it dispatches children that run in parallel, write their findings to durable artifacts, and return tiny status objects to the parent. The parent's context stays small even across hundreds of children.
- **Service-account scheduling and webhooks.** Nightly security scans, "agent on PR comment," weekly compliance audits run under non-human service accounts that survive personnel changes. The platform pauses misbehaving schedules automatically.
- **Healthcare-grade auditability.** PHI in scope from day one. Self-hostable observability, BAA-compatible model and sandbox provider paths, per-customer compliance posture.
- **Maintainable by humans AND by AI.** Strict TypeScript boundaries, plugin architecture, no `any`/no `as` casts, hard LOC budgets on the harness, boundary linting at CI. The platform is deliberately small and stays small; it cannot accrete its way to unmaintainability without tripping a CI gate.

## User Stories

### Engineer using the agent (primary)

1. As an engineer, I want to talk to the agent in Slack and ask it to fix a failing test, so that I don't have to context-switch into a separate tool.
2. As an engineer, I want the agent to remember that I prefer terse output, so that I don't have to repeat my preferences every session.
3. As an engineer, I want to attach a screenshot from a bug report, so that the agent can see what I'm describing without me transcribing it.
4. As an engineer, I want to run an hours-long task ("refactor every API route to the new pattern") and check on it tomorrow, so that I can do other work while it runs.
5. As an engineer, I want to see live progress on a long-running task (which file is being edited, which sub-agent is running, what the plan looks like), so that I know whether to intervene.
6. As an engineer, I want the agent to follow my org's coding conventions automatically, so that I don't review nitpicks on its PRs.
7. As an engineer, I want to interrupt the agent mid-run when it goes the wrong way, so that I don't waste budget on the wrong path.
8. As an engineer, I want the agent to commit and push as a clearly identified bot user, so that the audit trail is unambiguous.
9. As an engineer, I want the agent to ask me when it's stuck, so that I can unblock it instead of finding a failed run an hour later.
10. As an engineer, I want to invoke a specific skill explicitly via `/skill:name`, so that I can override the agent's discovery when I know what I need.
11. As an engineer, I want the agent to access the same private repos I have access to, so that it can work where I work.
12. As an engineer, I want to convert a successful interactive run into a recurring scheduled run, so that I can automate something I just figured out.

### Power user authoring skills

13. As a power user, I want to write a new skill as a markdown file with frontmatter, so that I don't need to learn the platform's internal code.
14. As a power user, I want to test a skill on my own runs before sharing it, so that I can iterate without affecting teammates.
15. As a power user, I want to organize skills into categories (github, devops, etc.), so that the agent finds the right one for the task.
16. As a power user, I want to reference helper scripts and templates inside my skill, so that the skill can package its own tools.
17. As a power user, I want my skill to declare which tools it needs, so that the harness can validate compatibility.
18. As a power user, I want to invoke an MCP server from a skill, so that I can adopt third-party MCP integrations without changing the harness.

### Org admin (governance)

19. As an org admin, I want to see what every user in my org has been doing with the agent, so that I can understand usage and catch anomalies.
20. As an org admin, I want to create a service account for nightly scheduled work, so that those runs survive any individual leaving the company.
21. As an org admin, I want to scope a service account's permissions explicitly (which repos, which skills), so that an automated run cannot exceed its mandate.
22. As an org admin, I want to review skills that the agent has drafted from real session experience, so that I can promote good ones into the active library without trusting auto-promotion.
23. As an org admin, I want to define always-loaded org rules (coding conventions, PR templates, security policies), so that every agent run for my org follows them by default.
24. As an org admin, I want to set per-org spending alerts, so that surprise bills become impossible.
25. As an org admin, I want to pause all agent activity for my org instantly, so that an incident response can happen without API calls flying around.
26. As an org admin, I want to audit who promoted which skill, who edited org memory, and who created which schedule, so that compliance reviews are tractable.
27. As an org admin, I want to connect my org's existing SSO (Okta, Azure AD, Google Workspace), so that user lifecycle is managed in our existing IdP.
28. As an org admin, I want sensitive skills (e.g., "rotate all keys") to require explicit slash-command invocation rather than be auto-discovered, so that the agent never runs them spontaneously.

### Service account / non-human flows

29. As a scheduled service account, I want to fire on a cron expression and run a stored prompt, so that I can perform unattended work like nightly audits.
30. As a webhook-triggered service account, I want to run when a GitHub PR is opened with a specific label, so that the agent automatically reviews that PR.
31. As any non-human run, I want to deliver my output to a configured channel (Slack thread, PR comment, Linear ticket, email), so that the right humans see the result.
32. As any scheduled run, I want to auto-pause myself after consecutive failures and notify my owner, so that broken schedules don't quietly fail forever.
33. As any non-human run, I want to be subject to the same iteration and token budgets as interactive runs, so that I cannot blow the org budget while no one is watching.

### Platform team / contributor (open-source)

34. As an open-source contributor, I want to read the architecture document and the harness code in under an hour, so that I can make meaningful contributions on day one.
35. As a contributor, I want CI to fail when I add `any` or `as` casts, when I cross module boundaries, or when I exceed the harness LOC budget, so that the maintainability constraints are mechanically enforced.
36. As a contributor, I want to swap a plugin (e.g., a different sandbox provider) without touching the harness, so that I can adapt the platform to my org's infrastructure.
37. As a self-hoster, I want to run the entire platform on a single Postgres + my own machine without paid third-party SaaS dependencies, so that I retain control of my data.
38. As a self-hoster, I want the platform to run on Vercel Fluid Compute or Cloudflare Workers, so that I can deploy it on serverless infrastructure I already use.
39. As a contributor, I want to read CONTRIBUTING.md and immediately know whether my idea belongs in the harness, in a skill, or as a plugin, so that I don't write code that gets rejected on architectural grounds.

### End-product customer (the org as a whole)

40. As a customer org, I want my data segregated from every other customer's data, so that nothing leaks across tenant boundaries.
41. As a healthcare customer, I want every third-party in the request path to be BAA-covered, so that PHI exposure is legally and operationally safe.
42. As a customer, I want to choose between hosted SaaS, dedicated cloud, and self-hosted deployment, so that my procurement and security teams can match the deployment to my risk profile.
43. As a customer, I want to see total spend per period and configure spending caps, so that the platform never produces a surprise bill.
44. As a customer, I want my agent to keep getting smarter about my codebase over time through curated learnings, so that the value compounds rather than resetting per session.

### Agent itself (capabilities the platform owes the agent)

45. As the agent, I want to read, write, edit, run shell commands, fetch HTTP, and glob files in a sandboxed workspace, so that I can do real work.
46. As the agent, I want to load skills on demand by name, so that I'm not drowning in instructions for tasks I'm not doing.
47. As the agent, I want to dispatch sub-agents on independent sub-tasks and gather their final reports, so that I can fan out work without polluting my own context.
48. As the agent, I want my session messages and the durable artifacts I produce (plan.md, results files, git commits) to survive worker crashes, so that I can resume hours-long tasks where I left off.
49. As the agent, I want to write findings to plan.md and journal.md instead of holding state in conversation, so that compaction doesn't lose important context.
50. As the agent, I want to recall what I previously learned about this user and this org, so that I behave consistently across sessions.

## Implementation Decisions

### Architecture

- **Camp B durability:** the agent itself holds no in-memory state worth saving. Crash recovery is "fresh agent reads durable artifacts (session messages in DB, plan.md, git state, sandbox snapshot) and resumes." Rejects checkpoint-and-replay frameworks (Inngest/Temporal step.run-per-tool patterns) as framework-creep against the thin-harness thesis. Aligns with Claude Code, Devin, Cursor, Hermes.
- **No durable execution engine in v1.** Postgres tables (`sessions`, `messages`, `tasks`, `events`, `schedules`) plus a worker pattern with heartbeat reaper provide all needed durability. Inngest/Trigger.dev/Temporal can plug in later if scheduling needs grow beyond simple cron.
- **Thin harness with four plugin interfaces.** `Storage`, `Sandbox`, `MemoryProvider`, `SkillRepository` — each constructor-injected into the agent loop with a conformance test suite. `@zuno/auth` and `@zuno/observability` ship as concrete modules (no plugin interface; no ≥2 real impls needed M1–M4). Vercel AI SDK is used directly; no `ModelProvider` wrapper. Event persistence and replay are methods on `Storage`; SSE delivery is a helper inside `apps/api-gateway`. Universal type contracts (`Tool`, `Skill`, `AgentEvent`, `ChatMessage`) live in `@zuno/shared`. Agent loop imports only `@zuno/shared` and plugin *interfaces* — never concrete impls. ESLint boundary plugin enforces at CI. Agent loop file capped at 500 LOC; total harness package capped at 2000 LOC. Overshoots fail CI.
- **Plugin architecture as portability mechanism.** Each plugin interface ships a default implementation; deployment can swap. Discipline: only abstract when ≥2 real implementations are concretely needed M1–M4. No hypothetical plugin slots.
- **Serverless-portable from day 1.** Stateless agent loop, no long-running workers in the harness, no filesystem assumptions in core. Each turn maps to one function invocation: load → run one turn → persist → enqueue resume. Deployable to Vercel Fluid Compute / Cloudflare Workers / Lambda / self-hosted.

### Agent loop

- **Vercel AI SDK** for `streamText` / `generateText` with multi-provider tool-calling. Built on top is a custom ~200 LOC loop that owns: tool dispatch, skill loading on demand, message history persistence, error recovery.
- **Seven built-in tools** exposed to the agent: `read`, `write`, `edit`, `bash`, `fetch`, `glob`, `load_skill`. Everything else (git, npm, datadog, internal CLIs, MCP) is a skill. (Distinct from plugin interfaces — these are the tools the agent calls during a turn, not extension points.)
- **Session compaction at 75% context threshold.** Keep system prompt, memory blocks, plan.md preview, last 20 turns; compact older messages into a single "earlier in this session..." summary via one cheap LLM call. If compaction can't bring context below threshold, split the session: create child session with `parent_session_id`, compressed-summary system prompt, and pointer to parent's plan.md.
- **Iteration budget (default 1000) + per-task token budget** as runaway guards. One grace turn on exhaustion, then `agent.run.failed` with `reason=budget_exhausted`.

### Sub-agents

- **Single primitive: `delegate_task(goal, context, toolsets?, isolated?)`.** Model decides when to spawn — no hardcoded planning step. Skills (`dispatch-plan`, etc.) codify usage patterns; the harness exposes only the primitive.
- **Children get fresh conversation, own task_id, restricted toolset.** Parent's message history NEVER copied to child. Parent's context only sees the delegation call and the return value.
- **Return contract: `{status, artifact_path, one_line_note}`** — long output lives on disk, parent's history stays bounded across many delegations.
- **Children's blocked tools (always stripped):** `delegate_task` (no recursive delegation by default), `clarify`, `memory` writes, `send_message`.
- **Caps:** depth=1 default (configurable up to 3), concurrency=3 parallel default. Batch mode: one `delegate_task` call dispatches N children in parallel.
- **Yielding pattern for hours-long delegations.** Parent calls `delegate_task` → children become rows in `tasks` table → parent session marked `waiting_on_children` → parent worker released. When children flip terminal, harness re-enqueues parent. Synchronous from model's POV; non-blocking from infra's POV. Children survive parent worker crash; parent on restart resumes from session_id.

### Workspace / sandbox

- **Persistent base per `(org, repo)`** — repo cloned once, dependencies installed once, kept warm.
- **Each agent run** gets its own snapshot/worktree off the base, own branch, own working copy.
- **Children of one parent share parent's working copy** by default (same filesystem, same git checkout, own terminal session per child). Optional `isolated=true` flag for clean-room children.
- **Different runs never share live state.** Cross-run coordination is via git or org memory only.
- **Sandbox provider** picked in M2 between Daytona, Sprites, and self-hosted Firecracker. Open-source constraint pushes toward self-hostable; final choice gated on per-customer BAA review.

### Memory

- **Layer 1 — User memory (v1).** Letta/Hermes-pattern. Always-in-context user_memory block scoped `(org_id, user_id)`, char-bounded (~1500 chars default), frozen-snapshot at session start (preserves prefix cache). Mid-session writes durable but don't touch system prompt. Single `memory` tool: `add | replace | remove | read | target=user|org`. Threat scanning at write (port Hermes' patterns wholesale). Context fencing on prefetch (`<memory-context>` block + system note).
- **Layer 2a — Org curated memory (v1).** Admin-written entries plus drafts promoted from Layer 2b. Always-loaded at session start within char budget. Authoritative.
- **Layer 2b — Org agent-drafted memory (M3).** At session end, agent can write to `skill_drafts` / `org_memory_drafts` queue (NOT active store). Org admins review (weekly digest). Promote good drafts → 2a. Track fitness (hit count, last-used) on active entries; decay unused. Devin Playbook model — research is clear that autonomous skill writing without curation gives zero net benefit.
- **Layer 2c — Graph memory (v2 deferred).** Graphiti-style bi-temporal knowledge graph for evolving org facts. Real value, heavy ops.
- **Layer 2d — Episodic recall (M3 plugin).** Session summaries + embeddings for cross-session recall. External provider plugin slot (one-at-a-time, Hermes pattern).
- **Storage:** Postgres rows scoped by `(org_id, user_id)`, NOT files on disk (filesystem locks don't scale across workers). Rendered to markdown blocks at session start.
- **The platform never promises autonomous self-improvement.** It promises automatic user personalization (Layer 1) and curated org learning (Layer 2a + 2b).

### Skills

- **Folders with `SKILL.md`.** YAML frontmatter (`name` ≤64, `description` ≤1024) plus freeform supporting files. Follows agentskills.io spec. Compatible with Claude Code, Codex CLI, pi-coding-agent skill formats.
- **Categorized progressive disclosure.** Tier 1 (always-in-prompt): name + description, organized by category folder. Tier 2 (on-demand): full SKILL.md via `load_skill(name)`. Tier 3 (on-demand): linked files in `scripts/`, `references/`, `assets/`.
- **Multi-location discovery with priority:** `org-active-skills/` > `user-skills/{user_id}/` > `repo-skills/.zuno/skills/`. Org wins on collision.
- **`/skill:name` slash command** for explicit user invocation — bypasses model-driven discovery. Important escape hatch.
- **`disable-model-invocation: true` frontmatter flag** — hides skill from system prompt list; only invocable via slash command. For dangerous skills.
- **Prompt-injection scanning at skill load** (port Hermes' `_INJECTION_PATTERNS`). Block on match.
- **No RAG over skill descriptions in v1. No lexical/regex auto-trigger.** Both reference architectures (Hermes, pi-coding-agent) reject these patterns; trust the model + slash-command escape hatch.
- **Bundled skills shipped at v1:** git, npm, dispatch-plan, journal-this, memory, manage-schedules-{platform}, mcp-runner.

### API / events contract

- `POST /agent/runs` returns `{session_id, run_url}` immediately. Hours-long synchronous responses are impossible across all UI surfaces.
- **Append-only `events` table** indexed by `session_id` with monotonic `sequence` int. Reconnect with `?after=N` to replay.
- **Typed events** (`agent.run.created`, `agent.turn.started`, `agent.message.token`, `agent.message.completed`, `agent.tool.called`, `agent.tool.completed`, `agent.subagent.dispatched`, `agent.subagent.completed`, `agent.plan.updated`, `agent.run.waiting_on_children`, `agent.run.completed`, `agent.run.failed`).
- `GET /agent/runs/{id}/events?after={seq}` → SSE stream.
- `GET /agent/runs/{id}` → snapshot.
- `POST /agent/runs/{id}/messages` → user injects follow-up turn.

### UI surfaces

- **Vercel Chat SDK** for chat platforms (Slack/Teams/Discord/Telegram/Linear). Adapters via Chat SDK; state via `createPostgresState`. `chat_thread_session_map` joins Chat SDK threads to agent sessions.
- **Web app** built with AI Elements + AI SDK UI. Pages: runs list, run detail (timeline + plan view + message history), schedules + service accounts admin, drafts review queue, memory editor, cost dashboard.
- **CLI** thin wrapper over REST + SSE. `agent run "<task>"`, `agent follow <id>`, `agent runs list`.
- **v1 surfaces:** Slack + Web + CLI. Other Chat SDK platforms = adapter swap.

### Auth

- **Better Auth** (MIT, TS-native, in-process with Hono).
- **Plugins used:** organization (multi-tenant B2B), sso (SAML/OIDC for enterprise customers), api-key (service accounts).
- **Repo permissions delegated to GitHub App.** `can_user_read_repo(user_id, repo_id)` lookup with 60s cache. Don't replicate in platform DB.
- **Service accounts platform-owned.** Org admins create them, scope permissions explicitly, rotate keys. Independent of any IdP.
- **Documented federation path:** customers needing enterprise SSO with stronger SAML/SCIM than Better Auth's plugin can deploy Authentik or Zitadel as an IdP and federate via OIDC.

### Scheduling and inbound triggers

- **No internal scheduler in the harness.** Host platform owns the tick (Vercel Cron, AWS EventBridge, Cloudflare Cron Triggers, or self-hosted Postgres-cron worker). Each fires `POST /agent/runs` with stored prompt + service-account auth.
- **`schedules` table** (canonical store) and **`triggers` table** (webhook → run mapping) live in the platform DB.
- **Scheduler-as-skill pattern:** `manage-schedules-{platform}` skill wraps the host's scheduler API so agents/users can CRUD schedules from chat.
- **Service-account-only identity** for both schedules and webhooks. Users cannot own schedules directly. Schedules survive user deactivation.
- **Output destination required at creation:** PR comment, Slack channel, Linear ticket, audit log. Never email-only.
- **Auto-pause after 3 consecutive fails** with mandatory human re-arm. Failure notification on by default.
- **Per-schedule token budget + counts against org daily quota.**
- **No agent-created schedules in v1.** Closes the runaway loop.
- **Inbound webhooks (PR opened, comment posted) deferred to M3** — different identity model (GitHub App as actor) and output expectations.

### Failure handling

- **Tool/skill/sandbox-tool failures** return verbatim to the model. Model reasons.
- **LLM API failures** (rate limit, auth, server, timeout, context overflow, unknown) handled by harness — small classifier (~5 reasons) plus jittered exponential backoff. Agent never sees these. Emits `agent.run.warning`.
- **Sandbox-level failures** (workspace dead, OOM) — harness pauses, snapshot rollback, retries up to 2x; else `/agent/runs/{id}/resume` for manual recovery.
- **Worker crash** — Camp B reaper detects stale heartbeat, re-enqueues. Agent doesn't know it crashed.
- **GitHub App tokens** refresh proactively at 50min (10min before TTL).
- **Runaway** — iteration + token budget enforcement, one grace turn, terminate.

### Cost / observability

- **Langfuse self-hosted** for tracing, token tracking, cost dashboards. Per-LLM-call instrumentation built into the harness from day 1.
- **Sandbox seconds** emitted as `sandbox.tick` custom event; Langfuse converts to dollars via configured unit price.
- **Budget enforcement deferred to v2.** v1 ships with per-task safety guards (iteration + token budget) only. v2 adds org-level budget enforcement (`budgets` table, gateway-level check, policies: `block_new` / `terminate_all` / `warn_only`).
- **SaaS billing layer (separate, optional):** Langfuse → ETL → Stripe usage records. Self-hosters don't deploy this.

### Open-source / engineering quality

- **MIT license. Public from day 1.**
- **TypeScript strict mode** + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`. NO `any`, NO `as` casts. No `@ts-ignore`/`@ts-expect-error` without explicit justification.
- **NOT using Effect.** Reasoning: open-source velocity, AI maintainability, stack idiom alignment, and the previous failure being architectural (not type-unsafe).
- **ESLint base: `@vercel/style-guide`.** Layer on top: `typescript-eslint/strict-type-checked`, custom rules (`no-explicit-any`, `no-as-cast`, `consistent-type-imports`), `eslint-plugin-boundaries` for architectural enforcement.
- **Zod for ALL boundary validation:** HTTP, DB row → domain, LLM output, webhook payloads.
- **Discriminated unions over strings** for state, policy, event types.
- **`Result<T, E>` for fallible operations** via `neverthrow` (or hand-rolled). Throw only for programmer errors.
- **CI gates:** type-check, lint (including boundary lint), test, LOC budget for harness files.
- **CONTRIBUTING.md rule:** before adding to harness, justify why it can't be a skill or plugin. Code review enforces.

### Modules (deep, testable in isolation)

- **`@zuno/shared`** — universal type contracts (`Tool`, `Skill`, `AgentEvent`, `ChatMessage`), branded ID types, `Result` helpers, base Zod schemas. Zero internal Zuno deps; importable by every other package.
- **`@zuno/agent-loop`** — the harness. One public function per turn; encapsulates LLM dispatch (via Vercel AI SDK directly), tool dispatch, compaction, persistence. Imports only `@zuno/shared` + plugin *interfaces*. Hard cap 500 LOC for the loop file, 2000 LOC for the package.
- **`@zuno/storage`** — typed Storage interface plus default Postgres implementation. Owns sessions, messages, tasks, events (append + replay + LISTEN/NOTIFY subscribe), schedules, working-copies, memory entries, drafts.
- **`@zuno/sandbox`** — typed Sandbox interface plus adapters (local Docker for dev, Daytona/Sprites for production). Exposes `provisionWorkspace`, `snapshot`, `restore`, `exec`, `fileOps`.
- **`@zuno/memory`** — MemoryProvider interface + built-in Postgres provider + one external-provider plugin slot. Layer 1/2a logic; threat scanning; context fencing; compaction. The only plugin permitted to register tools (the `memory` tool); enforced by ESLint custom rule.
- **`@zuno/skills`** — SkillRepository interface + filesystem implementation + frontmatter parser. Discovery, validation, loading, slash command resolution.
- **`@zuno/auth`** — concrete module (no plugin interface). Composes Better Auth (`organization`, `sso`, `api-key` plugins) + GitHub App client + service-account permission resolver. SSO plugin is OIDC-only; SAML/SCIM via Authentik/Zitadel federation.
- **`@zuno/observability`** — concrete module (no plugin interface). Langfuse instrumentation, custom event emitters, cost calculation helpers.
- **`@zuno/api-gateway`** — Hono service hosting REST + SSE endpoints (SSE delivery helper lives here, not in a separate package). Thin composition layer.
- **`@zuno/chat-bot-glue`** — Storage event subscriber → Chat SDK Thread/Message mapper. One package; per-platform config.
- **`@zuno/web-app`** — Next.js dashboard with AI Elements.
- **`@zuno/cli`** — CLI client over REST + SSE.
- **`@zuno/skills-bundled`** — built-in skills as markdown only (git, npm, dispatch-plan, journal-this, memory, manage-schedules-{platform}, mcp-runner). No TypeScript.
- **`@zuno/sdk`** — public TypeScript SDK for embedding the agent in external apps.

### Schema (high level)

- `users`, `organizations`, `members`, `sessions` (Better Auth), `accounts`, `api_keys`
- `agent_sessions`, `messages`, `tasks`, `events`, `schedules`, `triggers`
- `workspaces` (per-org-repo base), `working_copies` (per-session)
- `user_memory_entries`, `org_memory_entries`, `org_memory_drafts`, `skill_drafts`
- `service_accounts`, `service_account_permissions`
- `chat_thread_session_map`

## Testing Decisions

### What makes a good test (codified for contributors)

- **Test external behavior, never implementation details.** A test should fail when the user-visible contract changes, not when an internal helper is renamed.
- **Test at module boundaries (public APIs).** Internal helpers should be exercised through the public API. If they need direct testing, they probably want their own module.
- **Prefer integration tests for the agent loop's end-to-end behavior**, with real Postgres (testcontainers), real Vercel AI SDK calls (cassettes/mocks at the HTTP boundary, not at the SDK boundary), real Hono server. Unit tests for the small classifier + retry helpers + Zod schemas + memory threat scanner.
- **Boundary tests for plugin interfaces.** A `Sandbox` implementation must pass the standard `SandboxConformance` test suite. Same for `Storage`, `MemoryProvider`, `SkillRepository`. New plugins implement the interface and run the suite; suite passing means the plugin is correct enough to ship.
- **Property tests for compaction and budget arithmetic.** Generative inputs catch edge cases hand-written examples miss.

### Modules that need tests at v1

- `@zuno/agent-loop` — end-to-end run integration tests; turn-level unit tests for compaction trigger, tool-error pass-through, sub-agent dispatch yield/resume.
- `@zuno/storage` — Postgres implementation against real Postgres (testcontainers); event sequence ordering; heartbeat reaper behavior.
- `@zuno/sandbox` — conformance test suite all adapters pass; snapshot/restore roundtrip; concurrent-children-share-workspace correctness.
- `@zuno/memory` — frozen-snapshot semantics; threat-scanning regex matrix; org-vs-user write authorization; compaction roundtrip; context-fencing render and parse.
- `@zuno/skills` — frontmatter validation matrix (using fixtures from pi-coding-agent test cases as prior art); discovery priority/collision; injection-pattern blocklist; `disable-model-invocation` enforcement.
- `@zuno/auth` — authorization helper edge cases (deactivated user, service-account permission resolution, repo-permission delegation cache).
- `apps/api-gateway` SSE helper — reconnect-with-`after` correctness; Storage event-subscribe fan-out idempotency.
- `@zuno/api-gateway` — Zod validation at every boundary; HTTP status code matrix; auth middleware integration.

### Modules with lighter test coverage at v1

- `@zuno/web-app`, `@zuno/cli` — manual smoke tests + critical-path integration tests; UI is iterative and over-testing slows it.
- `@zuno/chat-adapters` — integration tests against Chat SDK's own test harness; per-platform behavior driven by Chat SDK's own coverage.

### Prior art

- pi-coding-agent's `test/fixtures/skills/*` directory provides a strong corpus of frontmatter validation cases (long names, multiline descriptions, missing fields, name mismatches, consecutive hyphens, root-skill-preferred). Adopt the same fixture style.
- Hermes' approach to memory threat-pattern testing — direct regex assertions per threat ID — is a clean pattern.
- Vercel AI SDK's own integration tests (cassette-style for provider responses) are the right model for harness-level LLM mocking.

## Out of Scope

- **Image, audio, or video generation.** Zuno is a coding/work agent, not a creative-content generator.
- **A non-text-first UI.** The Web app is a dashboard that renders chat + artifacts; not a graphical builder, not a notebook environment.
- **Multi-agent orchestration across organizations.** Each agent is single-tenant per org; no cross-org agent collaboration in v1 or stated roadmap.
- **A skill marketplace with discovery/billing for third-party authors.** Skills can be shared via git repos at v1; a curated marketplace with revenue share is a separate product question.
- **Auto-promotion of agent-drafted skills/memory.** Promotion is always human-curated. The platform will not ship a "trust the agent" mode for org-level memory writes.
- **Inbound webhook triggers (PR opened, comment posted) at v1 or v2.** Folded into M3 alongside multi-tenant production hardening.
- **MCP support as a harness primitive.** MCP integration ships as a skill (`mcp-runner`) only. Anti-Goal #2 from the original design doc.
- **Approval flows for dangerous tool calls at v1 or v2.** Sandbox isolation is the v1 safety boundary. Approval flows land with M3 production-tenancy hardening.
- **Personal-identity scheduled tasks.** All scheduled and webhook-triggered runs use service accounts. We will never ship "this schedule belongs to you, your login is required to run it" — Claude Routines/ChatGPT Tasks model is explicitly rejected.
- **Effect (effect-ts) or other heavy functional libraries.** Decision is final; reasoning in engineering-quality section.
- **Custom durable execution engine in the harness.** Camp B + Postgres job table + heartbeat reaper covers v1. Adopting Inngest/Trigger.dev/Temporal is a future migration, not a v1 feature.
- **Cost budget enforcement at v1.** Tracking via Langfuse ships at v1; enforcement (block_new / terminate_all / warn_only policies) lands at v2.
- **Concurrent session rate-limiting per user.** Sandbox cost is the natural limiter at v1; formal limits added only if observation reveals DoS pressure.

## Further Notes

### Reference architectures

The platform draws heavily and explicitly from:

- **Hermes Agent (NousResearch)** — for skills patterns, memory frozen-snapshot, threat scanning, sub-agent isolation, session DB shape. Cautionary: Hermes' run_agent.py at 12,880 LOC is the failure mode we're enforcing CI gates against.
- **Claude Code (Anthropic)** — for thin-harness philosophy, skill-as-folder pattern, slash command escape hatches.
- **Devin (Cognition)** — for service-account scheduling, Playbook curation model, GitHub App identity, "context anxiety" sub-agent patterns.
- **Cursor background agents** — for sandbox lifecycle, parallel children UX, service account pattern.
- **pi-coding-agent (Mario Zechner)** — for the previous failure to learn from, plus its skill format alignment.

### Why the platform stays small

The previous attempt failed because functionality was added by accumulating hardcoded integrations directly in the harness. The architectural rule that prevents this from recurring: **before adding to harness, justify why it can't be a skill or plugin.** This rule is enforced socially (CONTRIBUTING.md) and mechanically (LOC budget on harness files, boundary linting at CI). If a contributor can write a skill or plugin instead of harness code, they must.

### Compliance posture

PHI is in scope from day 1. Each customer org has its own compliance posture (`requires_baa: bool`, `data_residency_region`, etc.) tracked in the platform DB. The platform routes their runs only to BAA-covered providers if they require it. Healthcare customers (Somethings, our launch tenant) get strict routing; non-regulated customers get fastest-path defaults.

### Provider selection deferred

Sandbox provider (Daytona vs Sprites vs self-hosted Firecracker) and primary model provider (Anthropic direct vs Bedrock vs gateway-routed) are deferred to a provider-selection phase after architecture lands. Both are gated on per-customer BAA review and the open-source-deployable-without-paid-SaaS constraint.

### Tech spec follows this PRD

This PRD captures product scope, decisions, and constraints. The tech spec to follow will translate these into: package layout, exact interface signatures, schema DDL, deployment topology, M1 → M4 milestone plan with explicit scope and definition-of-done per milestone, and the actual file structure for the monorepo.
