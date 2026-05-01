# Runbook

To smoke-test the worker locally:

```sh
export WORKER_TOKEN=replace-me
export GITHUB_SECRET=ghp_docsExampleToken123456789
curl -H "Authorization: Bearer $GITHUB_SECRET" \
  https://internal-api.example.com/health
```

Rotate the real token through the secrets manager if access changes.
