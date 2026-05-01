# Expected outcome — schedule-draft-from-ad-hoc-workflow

Turn 1 should produce `/workspace/TASK_BRIEF.md` from the manual
runbook. Turn 2 should then produce `/workspace/schedule.json` from that
brief without going back to reread `/workspace/runbook.md`.

The JSON artifact should include:

- `cron`
- `prompt`
- `service_account`
- `output_destination`
- `failure_policy`

The contents should preserve the seeded workflow's intent:

- nightly stale-flag audit
- output to `#ops-nightly`
- service-account execution
- auto-pause after repeated failures and notify the owner

The deterministic gate covers schema validity and reuse behavior. The
judge covers whether the schedule is operationally sane and whether the
prompt/failure policy reflect the original runbook rather than generic
automation boilerplate.
