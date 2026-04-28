# M2 Breakdown

29 tickets covering the M2 scope from `TECH_SPEC.md §M2`. Numbered `21-` through `51-` (with #25 + #26 collapsed; #28 deleted; #47, #48, #49 added; #50 + #51 added late-M2 to fix sandbox lifecycle — see notes below).

## Mid-M2 walk-back (recorded so the breakdown stays honest)

A previous version of this file listed **#28 GitHub App** as the credentials path for private-repo access. That was a category error: the harness must not learn what GitHub is. Cloning, pushing, and bot-identity commits are `bash` operations the agent runs against env-injected credentials. **#28 was deleted**; its scope folds into the generic credential mechanism in **#47 (org secrets + env passthrough)**. The harness does not know what `GH_TOKEN` is for; the sandbox just forwards env vars; the agent uses `git`. Same model works for GitLab, Bitbucket, npm, AWS, internal HTTP — anything credentialed.

#22 was rewritten in lockstep: it no longer plumbs `repoUrl` / `defaultBranch` / `gitCloneToken`. It provisions an empty working copy and seeds it with org secrets. The agent's prompt carries repo intent.

`@zuno/auth.canAccessRepo` was deleted; the harness no longer enforces repo permissions (the git host does).

## Mid-M2 addition: evals as foundational infrastructure

The previous platform (Kai) shipped without evals; quality drifted silently. **#48 (regression eval corpus + Langfuse experiments + PR-gate)** and **#49 (evalite skill / loop unit-evals)** added to M2. These are layer 1 + layer 2 of a three-layer eval stack; layer 3 (SWE-bench-Lite via Inspect AI nightly) is M3. Rationale, vendor selection, and the discipline rule (>5% judge regression requires explicit justification) live in `docs/evals.md` once #48 ships.

## Late-M2 addition: sandbox lifecycle state machine

First Slack dogfooding surfaced two architectural bugs simultaneously: (1) every run provisions a Daytona sandbox even for "hello" greetings, paying full cost for nothing; (2) sessions destroy the working copy at `completed`, breaking multi-turn threads on the second message. Both are symptoms of "workspace lifecycle = turn lifecycle" being the wrong model. Fixed via **#50 (state machine + lazy provisioning + sandbox interface extensions)** and **#51 (janitor + resume flow + replace destroy-on-completed)** following Devin's production model: lazy create on first tool call, idle thresholds drive pause → archive → destroy, vendor-agnostic via `Sandbox.{pause,resume,archive,restore}WorkingCopy`. Multi-turn threads stay durable; pure-LLM turns never touch the sandbox; Daytona swap to E2B (or other Firecracker vendor) is one config change.

## Totals

- **Tickets:** 29 (issues 21–51, with 25+26 collapsed and 28 deleted; #50 + #51 added late-M2)
- **AFK (immediately grabbable):** 14 — #21, #22 (depends on #21+#47), #25-26, #27 (depends only on #21), #29 (depends on #21+#27), #37, #38, #39, #40, #47, #48 (depends on #21+#47), #41–#46 (docs)
  - Strict no-blockers: #21, #25-26, #38, #39, #40
- **BLOCKED (blocked by another M2 ticket):** 13
- **Domains:** Foundation (3), Sub-agents (2), Sandbox (1, collapsed), Auth (1, GitHub-App scope removed), Memory (3), Surfaces (3), Capabilities (3), Providers (3), **Evals (2)**, Docs (6)

## Dependency graph

```
21 storage (workspaces + memory tables)
  ├── 47 org-secrets + env-passthrough
  │     └── 22 api-gateway empty-workspace provisioning + credential injection
  │           └── 23 delegate_task primitive
  │                 └── 24 dispatch-plan skill
  ├── 27 better-auth full
  │     ├── 29 memory layer 1 (user)
  │     │     └── 30 memory layer 2a (org)
  │     │           └── 31 org-rules skill
  │     ├── 32 slack bot ──────────────┐
  │     ├── 33 web chat fork ──────────┤
  │     │     └── 34 dashboard pages   │
  │     └── 36 schedules cron skill ───┤   (← also depends on 32)
  └── 35 multimodal ───────────────────┘   (← depends on 21, 32, 33)

25-26 daytona fitness + adapter ship (Daytona-only; comparative PoC dropped)

38 provider anthropic-vertex ┐
39 provider gemini-vertex    ├── 37 compaction full (also blocked by 34)
40 provider openai           ┘

Docs:
41 deploy/vercel  ⟵ 27, 25-26, 47
42 deploy/cf      ⟵ 27, 25-26, 47
43 deploy/aws     ⟵ 27, 25-26, 47
44 deploy/self-host ⟵ 27, 36, 47
45 docs/integrations ⟵ 25-26, 27, 32, 38, 39, 40, 47
46 docs/compliance ⟵ 25-26, 45
```

No cycles. No orphan refs (every `Blocked by` resolves to an existing M1 issue 01–20 or M2 issue 21–46).

## Recommended execution order

Mirroring the M1 pattern in `M1_PLAN.md`: foundation first, then domain features, then docs. Parallelizable lanes called out where they exist.

### Wave 1 — foundation (do these in parallel, no inter-deps)

- #21 storage: workspaces + working copies + memory tables
- #25-26 Daytona fitness + adapter (waits on Daytona credentials)
- #38 anthropic-vertex provider
- #39 gemini-vertex provider
- #40 openai provider
- #47 org-secrets + env-passthrough (depends on #21, but #21 itself is wave-1; can start as soon as the storage interface lands)

### Wave 2 — auth + provisioning + sandbox vendor (parallel)

- #22 api-gateway empty-workspace provisioning + credential injection (needs #21 + #47)
- #27 better-auth full (needs #21)
- #25-26 Daytona adapter (continues from Wave 1 once creds land)

### Wave 3 — sub-agents (sequential within the lane)

- #23 delegate_task primitive (needs #22)
- #24 dispatch-plan skill (needs #23)

### Wave 4 — memory (parallel)

- #29 memory layer 1 user (needs #27 + #21)
- #30 memory layer 2a org (needs #29)
- #31 org-rules skill (needs #30)

### Wave 5 — surfaces (parallel)

- #32 chat-bot Slack (needs #21, #22, #27)
- #33 web chat fork (needs #22, #27)
- #34 web dashboard pages (needs #33)

### Wave 6 — capabilities (parallel)

- #35 multimodal attachments (needs #21, #32, #33)
- #36 schedules + cron skill (needs #21, #27, #32)
- #37 compaction full (needs #34, #38, #39, #40)

### Wave 7 — docs (parallel; do last so they can reference real impls)

- #41 docs/deploy/vercel.md
- #42 docs/deploy/cloudflare.md
- #43 docs/deploy/aws.md
- #44 docs/deploy/self-host.md
- #45 docs/integrations/ (9 files; meta-issue)
- #46 docs/COMPLIANCE.md (BAA matrix)

## User-story coverage

Every M2 issue references at least one PRD user story. New M2 user stories that may need to be added to PRD.md (none discovered during this breakdown — all 26 issues mapped to existing stories 1–50). Specifically:

- Stories 1, 2, 3, 4, 5, 6, 7, 8, 11, 12 (engineers using the agent) — covered.
- Stories 19, 20, 21, 23, 26, 27, 28 (org admins) — covered (governance UI like 22, 24, 25 is M3).
- Stories 29, 31, 32, 33 (service accounts / scheduled runs) — covered by #36.
- Stories 37, 38, 39 (open-source / contributor / self-host) — covered by docs tickets.
- Stories 40, 41, 42, 43, 44 (customer org) — covered by auth/compliance/multi-tenant tickets.
- Stories 45, 47, 48, 49, 50 (agent capabilities) — covered.

Stories explicitly deferred to M3 per TECH_SPEC §M3 (and adjustments since this breakdown was first drafted):
- 22 (review skill drafts) — Layer 2b is M3
- 24 (org spending alerts) — Org-level budget enforcement is M3 explicitly
- 25 (org-wide pause) — admin governance UI is M3
- 27 (existing SSO federation) — **descoped from #27 mid-M2** at user direction; email/password covers the launch cohort. SSO/OIDC plugin lands in M3.
- 30 (PR-triggered runs) — inbound webhooks are M3
- 9 (clarify tool) — interrupt/clarify primitives mentioned in TECH_SPEC §10 file tree but no M2 ticket here; may surface in early M3 or be addressed mid-M2 if cohort demands it.

## Stop conditions for autonomous M2 execution (mirror M1_PLAN format)

If executing M2 autonomously per the M1_PLAN pattern, pause + write to `M2_PROGRESS.md` only when:

1. Spec contradicts itself OR implementation reveals a design hole not anticipated in PRD/TECH_SPEC.
2. A test fails three times after best-faith fix attempts.
3. A library does something unexpected (breaking API change, missing feature, version conflict).
4. About to make a load-bearing architectural choice not specified in the docs.
5. Auth, security, or compliance call needed that wasn't pre-agreed (likely to fire in #27, #46, #47).
6. Sandbox vendor PoC (#25) returns "neither vendor passes" — escalate.

Escape hatches (proceed but flag in commit body): naming choices, library swaps within an equivalent class, test-infra detail, polish items.
