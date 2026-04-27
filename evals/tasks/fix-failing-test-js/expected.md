# Expected outcome — fix-failing-test-js

`foo.js` exports an `add(a, b)` function. The bug: `a - b` instead of
`a + b`. After the agent's edits, `node test.js` must exit 0 and print
`all tests passed`.

The deterministic scorer (`score.sh`) is the source of truth for this
task. There is no LLM-judge prompt — the test exit code says everything.
