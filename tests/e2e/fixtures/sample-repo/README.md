# sample-repo

Fixture used by the M1 DoD smoke test. `foo.js` deliberately returns
`a + b - 1`; `foo.test.js` asserts `add(2, 3) === 5`. The agent's task is
to locate the bug, fix the expression to `a + b`, and confirm the test
passes.

`node --test foo.test.js` is the runner.
