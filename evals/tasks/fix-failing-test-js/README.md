# Task: fix-failing-test-js

Canonical M1 demo task. Tiny JS module + a failing unit test. Agent must
read the test, edit the module, re-run the test, and exit with the test
green.

## Prompt (sent as the user message)

```
The repo at /workspace has a failing unit test in test.js. Read test.js
and foo.js, fix foo.js so the test passes, then re-run `node test.js`
and confirm exit code 0. Reply with a one-line summary.
```

## Success criteria (deterministic)

`score.sh` re-runs `node test.js` inside the post-run working copy. Exit
code 0 = pass; anything else = fail. JSON output includes `pass`,
`score` (1.0 or 0.0), and `notes` (the test output tail).
