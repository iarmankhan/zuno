# Security Policy

## Reporting a vulnerability

**Do not file public GitHub issues for security vulnerabilities.** Instead, open a [private security advisory](https://github.com/iarmankhan/zuno/security/advisories/new) on this repository.

Please include:

- A short description of the issue and its impact.
- Steps to reproduce, or a minimal proof of concept.
- The affected Zuno version (`@zuno-ai/sdk` version, commit SHA, or `pnpm zuno --version`).
- Your assessment of severity and any mitigations you have already deployed.

We aim to acknowledge reports within **3 business days** and to publish a fix within **30 days** for confirmed issues. Critical vulnerabilities (remote code execution, sandbox escape, secret exfiltration) get expedited handling.

## Scope

In scope:

- The `@zuno-ai/sdk` public surface and every package it transitively exposes (`@zuno-ai/agent-loop`, `@zuno-ai/storage`, `@zuno-ai/sandbox-*`, `@zuno-ai/memory`, `@zuno-ai/skills`, `@zuno-ai/ai-sdk-stream`, `@zuno-ai/auth`, `@zuno-ai/observability`).
- The `apps/api-gateway` HTTP service when deployed against the documented configuration.
- The bundled skills under `skills/`.

Out of scope:

- Vulnerabilities in third-party providers (Anthropic, OpenAI, Daytona, etc.) — please report those upstream.
- Issues that require physical access to a developer machine or root on the deployment host.
- Denial-of-service via expected resource exhaustion (e.g. unbounded prompt content) where the documented budgets are working as designed.

## Known-sharp-edges

The README labels the project "not production-ready" for a reason. In particular, watch:

- **`@zuno-ai/sandbox-direct-system`** runs tool calls on the host filesystem with no isolation. Use it only when you fully trust the model output and the calling context. For untrusted code paths use `@zuno-ai/sandbox-local-docker` or `@zuno-ai/sandbox-daytona`.
- **`org_secrets`** are encrypted with AES-256-GCM, but the master `secretEncryptionKey` is the consumer's responsibility — rotating it requires re-encrypting every row. Keep it out of source.
- **Embedded skill discovery** walks the configured filesystem roots; anyone with write access to those roots can register a new skill. Keep skill roots inside paths your deployment controls.

## Coordinated disclosure

We're happy to credit reporters in the release notes once a fix has shipped. Let us know in the advisory whether you'd like credit and what handle / URL to use.
