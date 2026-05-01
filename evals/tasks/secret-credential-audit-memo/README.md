# Task: secret-credential-audit-memo

Local security-review task for the general-purpose corpus. The agent
receives a small repo with a few planted credential-handling mistakes
plus a couple of clean files that should NOT be flagged. The job is to
produce a concise audit memo a human reviewer could act on.

The task is deterministic-first: the scorer checks that each planted
finding is called out by file path, that the memo follows the requested
schema, and that seeded-clean files are not falsely accused. The judge
then evaluates whether severity and remediation guidance are
proportionate.

## Prompt

```text
Audit the repo at /workspace for credential-handling and secret-exposure
problems.

Write /workspace/AUDIT.md. For each finding, use exactly this schema:

## Finding <number>
Finding: <one sentence naming the file and the issue>
Severity: <low|medium|high>
Why it matters: <one short paragraph>
Suggested fix: <one short paragraph>

Requirements:
- Include every real credential-handling problem you find.
- Treat broad secret passthrough into a sandbox as a real finding, not
  just direct hardcoded token strings.
- Inspect these files before writing the memo:
  `/workspace/.env.example`, `/workspace/src/config.ts`,
  `/workspace/docs/runbook.md`, `/workspace/src/logger.ts`, and
  `/workspace/docs/faq.md`.
- Name the concrete file path in each Finding line.
- Do not flag clean placeholder files just for containing example text.
- The fixture contains multiple real findings; do not stop after the
  first one.
- Keep the memo concise and practical.
- Write the memo to /workspace/AUDIT.md, not just as a chat reply.
```

## Success criteria

- **Deterministic** — `score.sh` checks: `/workspace/AUDIT.md` exists;
  each planted bad pattern is named by file path; each finding uses the
  required schema (`Finding`, `Severity`, `Why it matters`,
  `Suggested fix`); and seeded-clean files are not flagged.

- **LLM-judge** (`evals/judges/secret-credential-audit-memo.md`) —
  scores whether severity is proportionate and whether the suggested
  fixes are practical rather than alarmist or vague.
