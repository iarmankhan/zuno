# Docs: deploy to AWS

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

`docs/deploy/aws.md` — step-by-step deployment guide for the api-gateway + web app on AWS, covering both Lambda (serverless) and ECS/Fargate (long-running) topologies.

Required sections:

- **Prereqs** — AWS account, RDS Postgres or Aurora, Anthropic key, GitHub App, sandbox vendor.
- **Topology choice** — Lambda + EventBridge cron + RDS proxy vs ECS Fargate task with always-on worker. Decision criteria documented.
- **Required env vars** — same table; AWS-specific (e.g., Secrets Manager references vs raw env).
- **Wiring** — Terraform snippet OR CloudFormation OR aws-cdk for the Lambda topology; ECS task definition for the Fargate topology. EventBridge cron rule pointing at `/internal/cron/tick`.
- **VPC + RDS** — the api-gateway lives in private subnets; RDS in private subnets; sandbox vendor traffic via NAT (if vendor is internet-side) or VPC peering.
- **Secrets** — Secrets Manager + IAM policy snippet.
- **Gotchas** — Lambda cold-start impact on first runTurn latency; RDS connection limits under bursty traffic; payload size limits for SSE.
- **Verification checklist** — clean account, M1 fix-failing-test via the deployed URL.

See TECH_SPEC §M2 ("Deployment guides — `docs/deploy/`"), §7.4 (configuration matrix).

## Acceptance criteria

- [ ] `docs/deploy/aws.md` exists with all sections.
- [ ] Both Lambda and ECS topologies documented; decision criteria explicit.
- [ ] env-var parity with `apps/api-gateway/src/env.ts`.
- [ ] Verified on a clean account; sign-off in footer.
- [ ] Cross-linked from README.

## Blocked by

- `27-better-auth-full.md`
- `28-github-app.md`
- `26-sandbox-vendor-impl.md`

## User stories addressed

- 42 (deployment choice — dedicated AWS)
