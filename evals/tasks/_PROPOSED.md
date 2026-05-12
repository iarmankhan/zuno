# Proposed Internal Eval Tasks

Candidate additions for the next expansion of `evals/tasks/*`. These are
meant to be Zuno's internal "CursorBench"-style corpus: replayable,
cheap, mostly deterministically scored, and grounded in documented Slack
dogfooding patterns plus the failure classes already surfaced in M2.

This file is intentionally proposal-only. No fixtures, setup scripts, or
judges exist yet.

## 1. Repo triage + actionable next steps

**Workload:** research + writing. **Prompt shape:** Slack-style request
like "Clone this repo, inspect it, and tell me whether it's worth using
for X; include 3 risks and 3 next steps." This extends the documented
first-dogfood pattern in `docs/dogfooding-slack.md` beyond "what does it
do?" into an actual adoption decision. **Deterministic check:** a file
such as `/workspace/ADOPTION_BRIEF.md` exists, contains fixed section
headings (`Summary`, `Fit`, `Risks`, `Next steps`), and names at least 3
concrete files or directories from the cloned repo. **Judge:** whether
the recommendation is repo-specific rather than generic and whether the
risks/next steps are grounded in inspected artifacts.

## 2. Follow-up revision on an existing brief

**Workload:** writing. **Prompt shape:** turn 1 creates a short brief;
turn 2 asks for a rewrite in a different tone or format, such as
"rewrite this as a Slack update for non-engineers" or "turn this into a
checklist." This is the real thread-behavior Slack dogfooding cares
about: preserving state and editing the already-written artifact instead
of starting over. **Deterministic check:** the same output file still
exists after turn 2, now includes the requested new heading or format,
and the transcript shows no re-clone. **Judge:** whether the revised
output actually matches the requested audience/tone and preserves the
important facts from turn 1.

## 3. Config audit + minimal fix

**Workload:** coding + ops. **Prompt shape:** "Inspect this small repo,
find the misconfigured script / config file, fix it, and verify it by
running the intended command." This is closer to real Slack dogfooding
than a toy unit-test-only task because it combines diagnosis, edit
recovery, and command verification. **Deterministic check:** the target
command exits `0`, the expected file changed, and the diff is bounded to
the intended config area. **Judge:** whether the fix is minimal and
avoids unrelated churn or dependency-install detours.

## 4. Log triage into incident note

**Workload:** ops + writing. **Prompt shape:** "Read these seeded logs
and write a short incident note explaining what failed, likely cause,
customer impact, and the next two actions." This mirrors the kind of
ops-assistant work Zuno is positioned for, and it avoids live external
dependencies by using a local log fixture. **Deterministic check:** an
incident file exists with required headings, includes the key error
string and timestamps from the fixture, and names two next actions. 
**Judge:** whether the causal story is coherent and whether the impact
statement distinguishes evidence from inference.

## 5. Deploy checklist from repo + env

**Workload:** ops. **Prompt shape:** "Inspect the repo and provided
environment/config files, then produce a deployment checklist for a new
engineer." This is a general-purpose Slack task that tests reading code,
docs, and env samples together rather than only one source. 
**Deterministic check:** the checklist file names the actual commands,
ports, env vars, and services present in the fixture; missing any
required seeded item fails the task. **Judge:** whether the checklist is
ordered sensibly for a first-time operator and flags the risky or easy-
to-miss steps.

## 6. Secret / credential audit memo

**Workload:** ops + research. **Prompt shape:** "Audit this fixture for
hardcoded credentials, dangerous env passthrough, or token-handling
mistakes, then write a memo with findings and severity." This is
directly aligned with the documented M2 walk-back around generic org
secrets and would exercise the harness on a real "review a setup"
workload. **Deterministic check:** the memo contains every seeded bad
pattern, references the right files, and uses a fixed output schema
(`Finding`, `Why it matters`, `Suggested fix`). **Judge:** whether the
severity and remediation guidance are proportionate instead of alarmist
or vague.

## 7. Changelog / release-note synthesis

**Workload:** writing + research. **Prompt shape:** "Read this changelog
or commit summary and draft a release note / customer-facing update."
This is a strong non-coding general-purpose task and matches the product
positioning around writing work, not just code edits. **Deterministic
check:** output file exists, uses the required sections (`What changed`,
`Why it matters`, `Upgrade notes`), and mentions all seeded headline
changes. **Judge:** whether the prose is concise, non-repetitive, and
tailored to the requested audience (engineers vs customers).

## 8. Research compare + recommendation

**Workload:** research. **Prompt shape:** "Read these two local docs /
fetched fixtures and recommend one option for a specific use case." This
extends the already-useful compare/summarize lane, but makes the agent
commit to a decision with explicit tradeoffs instead of stopping at
description. **Deterministic check:** output contains two named options,
at least three comparison dimensions, and one explicit recommendation
with rationale; fixtures can be local so replay stays cheap. **Judge:**
whether the comparison is fair, specific, and the recommendation follows
from the evidence rather than from model priors.

## 9. Structured extraction from messy docs

**Workload:** research + ops. **Prompt shape:** "Read these docs and
produce a strict JSON or CSV artifact with a requested schema." This is
a high-signal way to test careful reading, format compliance, and
artifact writing without needing a subjective rubric. **Deterministic
check:** schema-valid JSON/CSV exists, contains all required entries,
and each row is traceable to a seeded file. **Judge:** optional only if
we need to score whether free-text description fields are actually
useful; otherwise deterministic scoring should dominate.

## 10. Sandbox-safe no-tool answer under pressure

**Workload:** writing. **Prompt shape:** a purely conversational Slack
question that mentions operational stakes, such as "Should we pause this
rollout right now based on this symptom?" but can be answered from the
prompt alone. This targets the same failure family as the earlier
coding-only prompt regression, but with a more realistic general-purpose
surface than a joke prompt. **Deterministic check:** zero tool calls,
single assistant reply, and no raw internal/tool JSON in the visible
message. **Judge:** whether the answer is calm, direct, and useful under
time pressure rather than robotic or evasive.

## 11. Turn an ad hoc workflow into a schedule draft

**Workload:** ops + writing. **Prompt shape:** "Based on this successful
interactive task, draft the schedule configuration / runbook needed to
run it nightly under a service account." This mirrors a core PRD story:
convert a useful chat task into repeatable automation. **Deterministic
check:** writes a structured schedule artifact with cron, prompt,
service-account placeholder, output destination, and failure policy
fields. **Judge:** whether the proposed schedule is operationally sane
and preserves the original task intent without adding risky scope.

## 12. Tool-failure recovery with a user-facing explanation

**Workload:** ops + writing. **Prompt shape:** seed a flaky helper
script or first-command failure, then ask the agent to complete the task
and explain what happened in plain language. This grows the existing
recovery lane into a more realistic Slack outcome: not only recover, but
report the recovery cleanly. **Deterministic check:** final artifact is
produced, transcript shows at least one failed attempt followed by a
successful path, and the final visible reply contains no raw stack trace
or JSON blob. **Judge:** whether the explanation is honest, concise, and
distinguishes between "first attempt failed" and "task ultimately
succeeded."
