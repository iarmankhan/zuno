# Production feedback loop — design notes

> Status: parked design, not yet built. Pick up after v1 has soaked in
> production for ~2 weeks so there's real data to label. See conversation
> 2026-05-08 (`signal-infra-planning`) for the discussion this came out of.

The mechanism that turns shipped agent into improving agent. Without it
we're staring at thousands of conversations with no way to prioritize.
Cursor calls their version "Cursor Blame"; Anthropic's
"Demystifying evals for AI agents" describes the same loop.

## The four stages

```
┌────────────┐    ┌──────────┐    ┌────────────┐    ┌──────────────┐
│ 1. Capture │ -> │ 2. Signal │ -> │ 3. Triage │ -> │ 4. Promote   │
│ traces     │    │ quality   │    │ candidates │    │ to corpus    │
└────────────┘    └──────────┘    └────────────┘    └──────────────┘
```

| Stage | Status | Gap |
|---|---|---|
| Capture | Done | `events`, `messages`, `agent_events` already persist with full fidelity. The eval `transcript.json` / `events.json` / `tool-calls.json` artifacts prove the data shape is sufficient. |
| Signal | Missing | No `feedback` event kind, no Slack reaction ingest, no implicit-quality heuristics. |
| Triage | Missing | No UX for browsing flagged sessions, labeling them, exporting them. |
| Promote | Missing | No tool that turns a session into an `evals/tasks/<id>/` scaffold. |

## Two kinds of signal

**Explicit** (high-precision, low-recall):
- 👍 / 👎 reactions on the bot's final Slack message
- `/zuno-bad` slash command
- (Later) a web reviewer UI

**Implicit** (free, lower-precision, higher-recall):
- `agent.run.failed` events (already captured) — automatic candidates
- Sessions where the user immediately followed up with "no", "stop",
  "actually", "that's wrong" patterns
- `budget_exhausted` and `model_empty_output` end reasons
- Sessions where the agent wrote a file the user then edited within
  ~5 min in a different surface (signal: agent's output wasn't usable)

Want both. Explicit = gold-standard label set; implicit fills the long tail.

## Minimum viable slice (~3–5 days, in priority order)

1. **`agent.run.feedback` event kind.** Add to `@zuno/shared` events.ts.
   Schema: `{rating: '+1' | '-1', userId, comment?: string}`. Update
   `event-mapper.ts` Zod parser. ~half day.
2. **Chat-bot reaction listener.** Verify Vercel Chat SDK reaction event
   API. When a reaction lands on a message the bot sent, look up the
   session via `chat_thread_session_map`, append an
   `agent.run.feedback` event. ~1 day.
3. **`tools/list-feedback.ts`.** CLI that queries: all sessions with 👎
   in past N days, plus all sessions with `agent.run.failed` whose
   failure reason isn't `cancelled_by_user`. Outputs session ID +
   user prompt + final assistant message. Run weekly. ~half day.
4. **`tools/promote-to-eval.ts`.** Given a session ID, scaffold a draft
   `evals/tasks/<id>/`: extract the user prompt into `README.md`'s
   `## Prompt` block, copy the working-copy state into `repo/`, stub
   out `setup.sh` and `score.sh`. Human writes the scorer + judge.md.
   ~1–2 days.

After this lands: weekly cadence — run list-feedback, triage 5–10
candidates, promote 1–2 into the corpus. The flywheel.

## Two design constraints to honor from the start

### PHI anonymization

Somethings is healthcare. Production traces WILL contain PHI (patient
names, dates, IDs). The promote pipeline must redact before writing
the fixture, or the eval corpus becomes a compliance liability.

Two paths:
- **Redact at promote time.** A regex/LLM redaction pass; refuse
  promotion if confidence is low. Easier to ship.
- **Encrypt the corpus alongside production storage.** Stronger, but
  adds infra and breaks the "fixture is plain markdown + repo files"
  shape that makes evals easy to inspect.

Start with redact-at-promote; revisit if it's too leaky.

### Selection bias

Reactions skew toward outraged users (loud minority). Implicit
failure signals skew toward the inverse. If you train only on what
users complain about, the corpus over-fits to angry-user shapes.

Mix three sources so the corpus reflects actual usage distribution:
explicit reactions + implicit failure flags + random sampling from
all-passing sessions. ~70 / 20 / 10 split is a reasonable starting
point — tune from there.

## Where this fits the larger architecture

This is **Layer 2b memory's pattern applied to evals**. Architecture
decision 6 (HANDOFF.md) already says: *Layer 2b — drafts queue. Org
admins review weekly. Promote good drafts → 2a.* The eval-promotion
loop is exactly that shape: agent drafts (via failed sessions), human
curates, corpus grows. Same governance, same cadence, same
anti-autonomous-improvement discipline.

The admin review UI for Layer 2b memory promotions and for
eval-task promotions is the same UI shape — worth designing once,
likely as part of web v1.

## When NOT to build this

**Right now (May 2026).** v1 just shipped. Database is empty of real
production data. Feedback infra in an empty DB is wasted code. Soak
v1 for ~2 weeks first; come back to this when there's actual data to
label.
