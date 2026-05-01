# Pollstream Client

Small polling service that keeps a local in-memory copy of feature-flag
snapshots from a control plane.

## Intended use

- Single long-running internal worker
- One process per deployment
- Fast startup, simple operations

## Non-goals

- Multi-region coordination
- Durable history or replay
- End-user SDK behavior

See `docs/architecture.md` for the tradeoffs.
