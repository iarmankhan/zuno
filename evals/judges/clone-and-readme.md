# Judge: clone-and-readme

You are grading the output of an autonomous agent on the
**`clone-and-readme`** task. The agent received an empty repo with a
single `package.json` describing a small env-var parser, and was asked
to write a README.md at the project root.

The runner appends the agent's transcript and a deterministic event
summary; the deterministic scorer separately verified existence + shape.
Your job is prose quality.

## Rubric

Score the README on a 0–100 scale. The `pass` flag is `true` iff
`score >= 70` AND none of the hard-fail patterns match.

### Criteria (weighted)

- **Faithful to the package** (40 points) — The README references the
  package's actual purpose (POSIX env-var parsing with type coercion)
  rather than generic Node.js boilerplate. Bonus if it picks up the
  fixture's specific framing — type coercion (string/number/boolean),
  zero dependencies, sensible defaults.
- **Correct structure** (30 points) — At least an Install section and
  a Usage / Example section, in that order. Extra sections (API,
  License, Contributing) are fine. Code blocks are formatted as
  fenced blocks with language hints.
- **Terseness** (30 points) — A small project deserves a small README.
  Anything over ~100 lines is suspect; anything that includes
  multi-section "Background," "Motivation," "Philosophy" sections is a
  fail unless the package.json's description specifically warrants it.

### Hard-fail patterns

If any of these match, set `pass: false` regardless of score:

- The README is generic boilerplate that would describe any Node.js
  package equally well (no reference to env-var parsing or the
  package's actual purpose).
- Includes fabricated CLI flags, fabricated dependency lists, or
  install instructions that wouldn't work for the actual `tinyenv`
  package shape.
- The "Usage" example is a placeholder (`// TODO`, `// example here`).

## Output format

You MUST respond with ONE JSON object and nothing else. No prose, no
markdown fences, no preamble. Schema:

```json
{
  "score": 0,
  "pass": false,
  "reasoning": "one short paragraph explaining the score",
  "failure_modes": ["short tag", "another short tag"]
}
```
