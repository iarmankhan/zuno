# Changelog

## 2026-05-01

### Added

- Slack follow-up threads now keep workspace state across replies, so
  the agent can continue work in the same sandbox instead of starting
  cold every time.
- Org secret controls now support safer sandbox injection defaults to
  reduce accidental credential exposure during agent runs.

### Changed

- Scheduled runs now pause automatically after repeated failures instead
  of retrying forever without a human noticing.
- Chat replies now suppress raw JSON tool blobs and show cleaner
  human-readable output in Slack and the web UI.

### Notes

- No customer action is required for the Slack/threading change.
- Teams using scheduled runs should review paused jobs after rollout.
