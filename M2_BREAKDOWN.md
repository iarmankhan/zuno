# M2 Breakdown

25 tickets covering the M2 scope from `TECH_SPEC.md §M2`. Numbered `21-` through `46-` (with #25 + #26 collapsed into a single combined ticket mid-M2 — see Sandbox section).

## Totals

- **Tickets:** 25 (issues 21–46; #25 + #26 collapsed → `25-26-daytona-fitness-and-impl.md`)
- **AFK (immediately grabbable):** 12 — #21, #22 (depends only on #21), #25-26, #27 (depends only on #21), #29 (depends on #21+#27), #37, #38, #39, #40, #41–#46 (docs)
  - Strict no-blockers: #21, #25-26, #38, #39, #40
- **BLOCKED (blocked by another M2 ticket):** 13
- **Domains:** Foundation (2), Sub-agents (2), Sandbox (1, collapsed), Auth/GitHub (2), Memory (3), Surfaces (3), Capabilities (3), Providers (3), Docs (6)

## Dependency graph

```
21 storage (workspaces + memory tables)
  ├── 22 api-gateway provisioning
  │     └── 23 delegate_task primitive
  │           └── 24 dispatch-plan skill
  ├── 27 better-auth full
  │     ├── 28 github-app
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
41 deploy/vercel  ⟵ 27, 28, 25-26
42 deploy/cf      ⟵ 27, 28, 25-26
43 deploy/aws     ⟵ 27, 28, 25-26
44 deploy/self-host ⟵ 27, 28, 36
45 docs/integrations ⟵ 25-26, 27, 28, 32, 38, 39, 40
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

### Wave 2 — auth + provisioning + sandbox vendor (parallel)

- #22 api-gateway workspace provisioning (needs #21)
- #27 better-auth full (needs #21)
- #25-26 Daytona adapter (continues from Wave 1 once creds land)

### Wave 3 — sub-agents (sequential within the lane)

- #23 delegate_task primitive (needs #22)
- #24 dispatch-plan skill (needs #23)

### Wave 4 — memory + GitHub App (parallel)

- #28 github-app (needs #27)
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
5. Auth, security, or compliance call needed that wasn't pre-agreed (likely to fire in #27, #28, #46).
6. Sandbox vendor PoC (#25) returns "neither vendor passes" — escalate.

Escape hatches (proceed but flag in commit body): naming choices, library swaps within an equivalent class, test-infra detail, polish items.
