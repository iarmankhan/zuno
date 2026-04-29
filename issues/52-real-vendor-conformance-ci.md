# Real-vendor sandbox conformance in CI

**Type:** AFK
**Milestone:** M2 (quality)

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md), [HANDOFF.md](../HANDOFF.md)

## Background — why this exists

The Daytona conformance suite at `packages/sandbox-daytona/src/index.test.ts` is gated behind `RUN_REAL_VENDOR=1` *and* `DAYTONA_API_KEY`. Today, in practice, neither is ever set in CI — the suite has **never run on a PR**. Every Daytona-adapter bug we have shipped (`mkdir /workspace failed: AggregateError`, the in-process `copies` Map zombie problem, missing `waitUntilStarted`, opaque `stringifyError`, `autoDeleteIntervalMinutes` defaults) was first discovered by a human typing into Slack.

The conformance suite already tests the right things. What's missing is *running* it on every change to the adapter or its dependencies. CI runs the unit tests, lints, types, and LOC budget, then says "green" — and we ship adapter regressions that take days to surface in dogfooding. This violates the production-grade discipline `feedback_evals_from_start.md` codifies for the agent layer; it should apply to the platform layer too.

## What to build

### A. Daytona-real conformance job in GitHub Actions

`.github/workflows/vendor-conformance.yml` runs the Daytona conformance suite against a dedicated Daytona test account.

- **Trigger:** PRs that touch `packages/sandbox-daytona/**`, `packages/sandbox/**`, or `packages/sandbox/src/conformance/**`. Also nightly on `main`. Manual dispatch always available.
- **Setup:** `pnpm install`, then `RUN_REAL_VENDOR=1 DAYTONA_API_KEY=… DAYTONA_API_URL=… pnpm --filter @zuno/sandbox-daytona test`.
- **Concurrency:** group by `${{ github.workflow }}-${{ github.ref }}`, cancel-in-progress, so a force-push doesn't burn parallel sandbox quota against the same branch.
- **Timeout:** 25 min per job. The full conformance suite + provisioning is ~6–10 min on a warm account; the cap protects against vendor-side stalls.

### B. Test-account hygiene

Conformance tests already pass `autoDeleteIntervalMinutes: 5` — leaked sandboxes from a crashed CI job auto-collapse against the account quota within five minutes. Add a janitor step to the workflow that lists all test-account sandboxes older than 30 minutes labeled `zuno.session-id` and deletes them, so a pathological vendor failure that bypasses auto-delete doesn't accumulate.

### C. Vendor-rotation slot for a second adapter

Treat this workflow as the template for any future sandbox vendor (E2B, Modal, …). Each new adapter ships with its own conformance job in the same workflow file, gated on its own credentials secret. Adding a vendor never requires CI plumbing changes beyond appending a job.

### D. Cost guard

Cap the workflow at $X/month. Daytona's conformance run uses one paid sandbox per test (~17 in the suite + 1 recovery test = 18 sandboxes per run, ~5 min each = ~$Y per run at the small-tier price). PR runs are bounded by the per-PR concurrency group; nightlies are bounded by once-a-day cadence. Document the projected monthly burn in the workflow comment so the next contributor knows what they're authorizing.

### E. Local developer ergonomics

Document in `CONTRIBUTING.md` how a contributor without their own Daytona account can:
- run the local-docker conformance suite (free, covers most logic)
- request a `RUN_REAL_VENDOR=1` run on their PR via a label or `/run-vendor-conformance` comment, gated on a maintainer approving the workflow run (GitHub's `workflow_dispatch` + protected env approval)

This avoids the failure mode where every external contributor needs a paid Daytona account just to land a PR.

## Acceptance criteria

- [ ] `.github/workflows/vendor-conformance.yml` exists; runs on the listed triggers; concurrency group set; 25-min timeout.
- [ ] Daytona conformance suite executes against a real account on every PR that touches the listed paths. Job is **required** for PRs touching `packages/sandbox-daytona/**`.
- [ ] A deliberate regression (commit a `getRecord` change that drops the recovery path) is caught by the workflow and blocks merge.
- [ ] Janitor step deletes orphan test-account sandboxes older than 30 min before each run.
- [ ] `docs/dev-ci.md` (new, or section in existing) documents: how vendor-conformance is wired, how to opt-in via PR label, what the monthly cost ceiling is, what to do when the test account hits quota.
- [ ] `CONTRIBUTING.md` updated: external contributors don't need their own credentials; the maintainer-approved workflow path is the supported route.
- [ ] First green run on `main` is captured in the workflow's badge / status; subsequent regressions visible in PR checks.

## Out of scope

- Conformance for E2B / Modal / other vendors. Template established here; new adapters ship their own jobs as they land.
- Load testing or stress testing against Daytona. This is a correctness gate, not a perf gate.
- Daytona-side observability (metrics on what the conformance suite costs in vendor terms). Useful, but separate ticket.

## Trigger / definition-of-deferred

If implementation slips past M2, the de-risking move is to wire the workflow as `workflow_dispatch`-only (manual trigger) plus a `[run-vendor-conformance]` commit-message keyword that promotes to PR-required on relevant paths. That partial form lands in M2 even if the full automation slips one milestone — but does NOT defer past M3 under any circumstances. Per `feedback_no_v15_punts.md`: explicit milestone, explicit trigger, no soft v1.5.

## Blocked by

- Nothing. The conformance suite already exists; this ticket is pure CI plumbing.

## User stories addressed

- 36 (contributor: CI catches regressions before merge — extends to *vendor* regressions, not just type/lint)
- 38 (self-hoster: confidence that the upstream supports their vendor of choice)
