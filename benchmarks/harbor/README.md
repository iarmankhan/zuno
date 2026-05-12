# Harbor Benchmarks

This directory is a **parked prototype** for a Harbor-backed external
benchmark lane. It stays in the tree as design/reference material, but it is
not an active M2 workstream.

## Current status

- Harbor CLI is installed locally via `uv tool install harbor`.
- Harbor itself is validated on this machine with a one-task oracle sanity run against Terminal-Bench 2.
- Custom Harbor scaffolds exist at:
  - `benchmarks/harbor/zuno_gateway_agent.py`
  - `benchmarks/harbor/zuno_harness_agent.py`
- The Zuno↔Harbor bridge integration is **parked pending customer pull**.

## What is valid today

Two benchmark modes are possible, and they are **not** equally trustworthy:

1. **Harbor sanity runs**
   These verify that Harbor itself works locally.
   Example:

   ```sh
   harbor run -d terminal-bench/terminal-bench-2 -a oracle -l 1 -n 1 -y
   ```

2. **Zuno adapter runs**
   These send a task through a Zuno wrapper instead of a first-class benchmark
   substrate. They are useful only for:
   - checking custom-agent wiring
   - comparing prompt-only or public-web tasks where Harbor's environment is
     not the source of truth

## What is NOT valid yet

Running Zuno against environment-coupled Harbor datasets like Terminal-Bench
or SWE-Bench through the current bridge/adapter path is **not** a valid
benchmark lane.

Reason:

- Harbor expects the agent to act in the benchmark environment.
- Zuno's mainline architecture provisions its **own** sandbox
  (`local-docker` or `daytona`).
- The Harbor bridge tried to bolt Harbor's environment onto that model via an
  HTTP-proxied exec transport.

That means any reported number there would be misleading.

## Why the current bridge is parked

The prototype surfaced real issues, but they are intentionally **not** being
fixed in M2:

- `regex-log` repeatedly died at `turn_2_timeout_60000ms`
- the per-turn timeout wrapped both model inference and tool execution
- large shell/heredoc tool calls were brittle through the bridge transport
- the bridge path introduced its own failure surface instead of improving the
  core harness signal

This is a strategy call, not a cleanup failure. Zuno's M2 inner loop is the
internal eval corpus. Public benchmark work moves to M3 on top of Inspect AI,
not Harbor.

## Supported direction

- M2: expand `evals/tasks/*`, calibrate judges, keep `pnpm eval:real` healthy
- M3: run benchmark-style suites via **Inspect AI**
- Harbor: revisit only if a customer explicitly asks for a Harbor-backed
  number or workflow

## Files

- `zuno_gateway_agent.py`
  A Harbor `BaseAgent` implementation that calls a local Zuno gateway.
- `zuno_harness_agent.py`
  A parked attempt to run Zuno against Harbor-owned environments through a
  bridge transport.

## Running the gateway adapter

Start the gateway in a separate shell with dev auth bypass enabled:

```sh
set -a
source .env
export ZUNO_DEV_AUTH_BYPASS=true
export SANDBOX_KIND=local-docker
node --import tsx apps/api-gateway/src/server.ts
```

Then run Harbor with the custom agent:

```sh
harbor run \
  --agent-import-path benchmarks.harbor.zuno_gateway_agent:ZunoGatewayAgent \
  --ae ZUNO_API_URL=http://127.0.0.1:8080 \
  --ae ZUNO_AUTH_TOKEN=dev-token \
  ...
```

Use this only for tasks where the benchmark environment is not load-bearing.

## Working agreement

- Do not delete this directory.
- Do not spend more time on bridge timeout fixes, AbortController plumbing, or
  Harbor-specific transport redesign during M2.
- If benchmark work resumes, start from the project eval strategy note and the
  Inspect AI path first.
