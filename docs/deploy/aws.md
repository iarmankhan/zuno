# Deploy on AWS

Deploy Zuno's api-gateway on AWS — choose between Lambda (serverless, scales to zero) and ECS Fargate (always-on, simpler worker-loop semantics).

## Prereqs

- AWS account with permission to provision: RDS Postgres or Aurora, Lambda OR ECS, EventBridge, Secrets Manager, VPC + private subnets, NAT (if vendor egress is internet-side).
- Anthropic API key (or other provider — see [`docs/integrations/`](../integrations/)).
- GitHub App registered per [`docs/integrations/github-app.md`](../integrations/github-app.md).
- Sandbox vendor: **[TBD: M2 #26 sandbox vendor decision pending]** — Daytona, Sprites, or self-hosted Firecracker-on-EKS depending on the PoC outcome.

## Topology choice

| | Lambda | ECS Fargate |
|---|---|---|
| **Always-on worker** | No (cron-driven, like Cloudflare) | Yes (one Fargate task = one always-on worker) |
| **Cold start** | 200-1500ms; matters for first turn | None |
| **Cost at low volume** | ~$0 | ~$15/mo per task minimum |
| **Cost at scale** | linear in invocations | flat per task |
| **Per-invocation timeout** | 15 min max | None |
| **Operational complexity** | low | medium (load balancer, target group, etc.) |

**Pick Lambda** if you're starting out, have low-to-medium volume, and don't need sub-second turn pickup. **Pick Fargate** if you have a steady-state workload, want minimal cold-start surface, or your sandbox vendor demands a long-lived TCP connection (rare).

## Required env vars

Same shape as [Vercel](./vercel.md). Provide via Secrets Manager + IAM policy attaching the secret to the Lambda execution role / Fargate task role.

```hcl
# Terraform excerpt — Lambda topology
resource "aws_secretsmanager_secret_version" "zuno_env" {
  secret_id     = aws_secretsmanager_secret.zuno_env.id
  secret_string = jsonencode({
    DATABASE_URL          = aws_db_instance.zuno.endpoint_url
    BETTER_AUTH_SECRET    = random_password.better_auth.result
    BETTER_AUTH_URL       = "https://${var.domain}"
    MODEL_PROVIDER        = "anthropic"
    MODEL_ID              = "claude-sonnet-4-5-20250929"
    MODEL_API_KEY         = var.anthropic_api_key
    SANDBOX_KIND          = "[TBD: #26]"
    CRON_INTERNAL_TOKEN   = random_password.cron_token.result
  })
}
```

## Wiring

### Lambda topology

```hcl
resource "aws_lambda_function" "zuno_gateway" {
  function_name = "zuno-api-gateway"
  role          = aws_iam_role.lambda.arn
  handler       = "server.handler"
  runtime       = "nodejs22.x"
  timeout       = 900
  memory_size   = 1024
  vpc_config {
    subnet_ids         = aws_subnet.private[*].id
    security_group_ids = [aws_security_group.lambda.id]
  }
  environment {
    variables = {
      ZUNO_SECRET_ARN = aws_secretsmanager_secret.zuno_env.arn
    }
  }
}

resource "aws_cloudwatch_event_rule" "cron_tick" {
  name                = "zuno-cron-tick"
  schedule_expression = "rate(1 minute)"
}

resource "aws_cloudwatch_event_target" "cron_tick" {
  rule = aws_cloudwatch_event_rule.cron_tick.name
  arn  = aws_lambda_function.zuno_gateway.arn
  input = jsonencode({
    httpMethod = "POST"
    path       = "/internal/cron/tick"
    headers    = {
      "x-zuno-internal-token" = "[INJECTED_AT_DEPLOY_TIME]"
    }
  })
}
```

EventBridge fires `/internal/cron/tick` per minute (Lambda topology) — same pattern as Vercel + Cloudflare.

### ECS Fargate topology

```hcl
resource "aws_ecs_task_definition" "zuno_gateway" {
  family                   = "zuno-api-gateway"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = 512
  memory                   = 1024
  task_role_arn            = aws_iam_role.ecs_task.arn
  container_definitions = jsonencode([{
    name  = "gateway"
    image = "${aws_ecr_repository.zuno.repository_url}:latest"
    portMappings = [{ containerPort = 8080 }]
    secrets = [
      {
        name      = "DATABASE_URL"
        valueFrom = "${aws_secretsmanager_secret.zuno_env.arn}:DATABASE_URL::"
      },
      # ... one entry per env var
    ]
  }])
}
```

In Fargate, the in-process worker (M1 default) runs alongside the HTTP server, no cron needed.

## VPC + RDS

- api-gateway in private subnets.
- RDS Postgres in private subnets, security group allowing inbound from the api-gateway SG only.
- Sandbox vendor traffic: route via NAT if vendor is internet-side; if vendor is also in AWS, peer the VPCs.
- ALB / API Gateway in public subnets fronting the api-gateway (TLS termination + custom domain).

## Secrets

Use Secrets Manager. Reference by ARN in Lambda environment / ECS task secrets. Rotation via Secrets Manager rotation Lambda (annual for `BETTER_AUTH_SECRET` and `CRON_INTERNAL_TOKEN`).

## Gotchas

- **Lambda + Postgres connections.** Each Lambda invocation opens a fresh pool. Use RDS Proxy in front of the Postgres instance to pool across invocations.
- **Lambda cold-start latency.** Provisioned concurrency reduces cold starts at extra cost; for the first run after a quiet period the user sees ~1s latency.
- **Lambda payload size limits.** API Gateway caps at 10 MB; SSE streams need to flush regularly to avoid the buffer cap.
- **Fargate task auto-restart.** ALB health-check at `/healthz` ensures restarts on crash. The M1 reaper handles parent sessions whose worker crashed mid-turn.
- **VPC egress.** Sandbox vendor calls require NAT; account for cost.

## Verification

```sh
# After deploy:
curl https://zuno.your-aws-domain.com/healthz   # {"ok": true}
# Sign up, create org, then:
export ZUNO_API_URL=https://zuno.your-aws-domain.com
export ZUNO_AUTH_TOKEN=<session-token>
zuno run "fix the failing test" --repo https://github.com/your-org/your-repo
```

Watch CloudWatch Logs for the cron tick output (Lambda topology) or the always-on worker output (Fargate topology).

## Sign-off

**Verified:** [TBD] — sign here after running the verification on a clean AWS account, indicating which topology was used.
