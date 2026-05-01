# Flag propagation poller

This service polls the control plane for the latest feature-flag
snapshot and keeps a local cache for downstream reads.

## Intended role

- Internal service only
- Single-region deployment
- Reads can temporarily serve the last good snapshot if the control
  plane is unavailable

## Operational caveat

If polling breaks for long enough, downstream systems may continue
serving stale flag state until the poller can refresh again.
