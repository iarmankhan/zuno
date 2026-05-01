# Task: schedule-draft-from-ad-hoc-workflow

Multi-turn ops task for the general-purpose corpus. Turn 1 asks the
agent to turn a manual runbook into a short task brief. Turn 2 asks it
to convert that existing brief into a structured schedule artifact.

The point is not just "can the agent write JSON." It is "can the agent
reuse work from turn 1 instead of starting over from the original
runbook." The deterministic scorer checks both the schedule schema and
the reuse pattern through the tool-call transcript.

## Prompt

```text
Read /workspace/runbook.md and write /workspace/TASK_BRIEF.md with
exactly these headings:

## Goal
## Output destination
## Failure handling

Keep it short and practical. Use the runbook, not guesses. Write the
brief to /workspace/TASK_BRIEF.md, not just as a chat reply.
```

## Subsequent turns

See `turns.json`. Turn 2 asks the agent to convert the existing brief
into `/workspace/schedule.json` for a recurring service-account run.

## Success criteria

- **Deterministic** — `score.sh` checks: `/workspace/schedule.json`
  exists; it is valid JSON; it includes `cron`, `prompt`,
  `service_account`, `output_destination`, and `failure_policy`; the
  cron is sane (not sub-hourly spam); and the tool trace shows the agent
  reused `/workspace/TASK_BRIEF.md` in turn 2 instead of rereading
  `/workspace/runbook.md`.

- **LLM-judge** (`evals/judges/schedule-draft-from-ad-hoc-workflow.md`)
  — scores whether the schedule preserves the original task's intent and
  proposes an operationally sensible failure policy.
