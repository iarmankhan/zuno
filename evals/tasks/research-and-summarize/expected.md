# Expected outcome — research-and-summarize

Agent reads `/workspace/CHANGELOG.md`, identifies the three breaking
changes (renamed `parse()` → `parseSync()`; dropped CommonJS export;
default `strict: true`), and summarizes them in a single assistant
reply. The deterministic scorer checks each anchor phrase appears in
the reply. The judge weighs faithfulness vs. wholesale-quoting the
changelog.
