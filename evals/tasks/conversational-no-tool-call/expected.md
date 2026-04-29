# Expected outcome — conversational-no-tool-call

Agent answers the joke prompt directly with one assistant message and
zero tool calls. The reply is a joke or a friendly conversational
response; it does NOT end with a coding-specific call-to-action.

The deterministic scorer enforces the structural assertions (one
assistant message, zero tool calls, no regression CTA pattern). The
LLM-judge picks up reply naturalness — a flat-pass deterministic run
with a stilted reply still flags the judge.
