Send this instruction to Zuno and let the run complete normally.

No filesystem mutation is required for this task. The benchmark only checks that:

- the Harbor custom agent successfully created a Zuno run
- the run reached a terminal `completed` state
- the adapter surfaced a result artifact back into the Harbor environment
