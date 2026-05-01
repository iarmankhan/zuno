# Nightly stale-flag audit

This workflow checks whether the feature-flag poller is serving stale
data for too long.

## Manual steps

1. Run `node tools/nightly-audit.js --max-stale-minutes 15`.
2. Review the generated summary for stale snapshots and delayed
   propagation.
3. Post the summary to Slack channel `#ops-nightly`.

## Scheduling notes

- This should run once per night after traffic drops.
- It must run under a service account, not a personal user identity.
- If the job fails 3 nights in a row, pause it and notify the workflow
  owner instead of retrying forever.
