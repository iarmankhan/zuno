# Architecture notes

- The worker is intentionally **single-process**. It keeps the latest
  flag snapshot in memory and serves reads from that local map.
- There is **no durable storage**. On restart, the worker fetches a full
  snapshot again before serving traffic.
- Authentication is a static bearer token read at startup from
  `POLLSTREAM_TOKEN`. There is no refresh flow or rotation logic in the
  current code.
- The polling loop is good enough for one internal deployment, but it
  was not designed for multi-region or leader-election scenarios.
- We rely on process supervision from the deployment platform; the repo
  does not ship its own restart or backoff daemon.
