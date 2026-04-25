# Sandbox: exec + fetch + signal cancellation

**Type:** AFK

## Parent PRD

[PRD.md](../PRD.md), [TECH_SPEC.md](../TECH_SPEC.md)

## What to build

Implement `Sandbox.exec` and `Sandbox.fetchHttp` on the local-docker adapter. Both honour `AbortSignal` for mid-call cancellation. `exec` uses `docker exec` (or equivalent) with stdin closed, stdout/stderr captured, configurable timeout (default 10 min per spec), and a stable URL allowlist for `fetchHttp` enforced inside the sandbox network policy.

Output truncation: cap stdout/stderr at a sensible size (e.g. 1 MiB combined); set `truncated: true` and discard the tail.

See TECH_SPEC §2 (built-in tool table — `bash`, `fetch` row), §3.2.

## Acceptance criteria

- [ ] `exec(workingCopyId, { command, timeoutMs, env }, signal)` returns `{stdout, stderr, exitCode, durationMs, truncated}`.
- [ ] `signal.abort()` mid-run kills the underlying process within 1s; returns `Result.err({ kind: 'timeout' })` or a cancellation marker.
- [ ] `timeoutMs` exhaustion kills the process and returns `timeout`.
- [ ] `fetchHttp` returns `{status, headers, body, truncated}`; respects an allowlist (configured via env in M1: `SANDBOX_FETCH_ALLOWLIST` regex list) and rejects non-allowlisted URLs with `permission_denied`.
- [ ] Tests: exec a long-running command, abort, assert it stops; exec a 1 MiB+ output, assert truncation; fetch an allowlisted URL succeeds, non-allowlisted rejects.

## Blocked by

- `02-sandbox-local-docker-provision.md`

## User stories addressed

- 7 (interrupt)
- 45 (run shell, fetch HTTP)
