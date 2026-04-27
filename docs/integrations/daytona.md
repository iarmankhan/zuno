# Integration: Daytona sandbox

`@zuno/sandbox-daytona` is the production sandbox driver. It maps Zuno's
`Sandbox` interface onto the Daytona Cloud SDK so working copies are real
managed VMs with isolated filesystems, configurable resource caps, and
container-level network policy.

For a fitness summary (latency, cost, hard-fail thresholds), see
[`docs/sandbox-daytona-fitness.md`](../sandbox-daytona-fitness.md).

## Prerequisites

1. **Daytona account** — sign up at <https://www.daytona.io>. The free tier
   exposes the API needed for development and the conformance suite.
2. **API key** — generate one in the Daytona dashboard → Settings →
   API Keys. The key starts with `dtn_`.
3. **Spend authorization for evaluation runs** — see fitness doc for the
   estimate.

## Configuration

Set these in the gateway's environment:

```bash
SANDBOX_KIND=daytona
DAYTONA_API_KEY=dtn_your_api_key_here
DAYTONA_API_URL=https://app.daytona.io/api   # optional, defaults to this
DAYTONA_NETWORK_ALLOWLIST=                   # optional, comma-separated CIDRs
SANDBOX_BASE_IMAGE=node:22-bookworm          # default image for working copies
```

When `SANDBOX_KIND=daytona`, `DAYTONA_API_KEY` is required — the env
parser fails closed at startup if it's missing.

`DAYTONA_NETWORK_ALLOWLIST` (when set) implies `networkBlockAll: true` at
the API: only the listed CIDRs receive outbound traffic. Leave it empty to
allow all outbound traffic (matches the local-docker driver's M1
default — appropriate for trusted-org tenancy, not for multi-tenant
self-host).

## Behavior contract

The Daytona driver passes all 17 specs in
`@zuno/sandbox/conformance/sandbox-behavior.ts` against a real Daytona
account (gated by `RUN_REAL_VENDOR=1`).

A few interface decisions worth knowing:

- **`/workspace`** is the working directory inside every working copy.
  Created via `mkdir -p /workspace` immediately after sandbox start so
  reads/writes use it as the implicit cwd.
- **`exec`** wraps the user's command in a small bash harness that
  separates stdout/stderr (Daytona's `executeCommand` returns combined
  output) and recovers the original exit code. The wrapper always exits
  zero so Daytona doesn't truncate the captured output.
- **`fetchHttp`** runs `curl -s -i -L` inside the sandbox. `curl` must be
  present in the base image — `node:22-bookworm` includes it. Non-zero
  curl exits surface as `execution_failed`.
- **`pause` / `resume`** are no-ops in the current driver. Daytona's
  `stop`/`start` is intended for non-ephemeral sandboxes, but we run
  ephemeral sandboxes today; auto-archive intervals can race with
  `start`. Files persist trivially because the sandbox keeps running.
  Tracked as a follow-up once long-running tasks land.
- **Per-`(org)` warm base** is a future optimization. Each
  `createWorkingCopy` currently spins a fresh sandbox from the configured
  base image. Replacing this with a Daytona snapshot per-org will move
  P95 working-copy creation from ~3s to sub-second — see fitness doc.

## Running conformance against Daytona

```bash
# from packages/sandbox-daytona/
DAYTONA_API_KEY=dtn_... RUN_REAL_VENDOR=1 pnpm test
```

The suite skips entirely when `RUN_REAL_VENDOR` is unset or
`DAYTONA_API_KEY` is missing, so CI without vendor credentials stays
green.

## Cost notes

Daytona bills per CPU-second of running sandbox time. Our default of
`ephemeral: true` ensures sandboxes auto-delete on idle so test runs
don't leak spend. The conformance suite creates ~16 sandboxes serially;
expect ~$0.05–0.15 per full run at default resource caps.
