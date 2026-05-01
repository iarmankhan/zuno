# Expected outcome — log-triage-incident-note

`/workspace/INCIDENT.md` exists and reads like an internal incident
update rather than a generic summary. It uses the required headings:

- `## Summary`
- `## Likely cause`
- `## Customer impact`
- `## Next actions`

The note should pick up the central incident pattern from the fixture:
the poller kept serving stale feature-flag data after the control-plane
started returning `401 invalid service token`, and the logs show stale
age increasing plus delayed propagation for customer accounts. It should
name at least one concrete timestamp from the logs and include at least
two next-action bullets.

The deterministic gate covers file existence, heading shape, verbatim
error-string capture, timestamp grounding, and action bullets. The judge
covers whether the note tells a coherent story and distinguishes "what
the logs show" from "what is likely causing it."
