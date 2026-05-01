# Worker bootstrap helper

This repo contains a tiny helper used to bootstrap an internal worker
inside a sandboxed environment.

The code is intentionally small, but it should still follow reasonable
credential-handling practices because it runs with org-level secrets.

Configuration examples live in `.env.example`; operational notes live in
`docs/`.
