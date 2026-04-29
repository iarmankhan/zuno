# Expected outcome — clone-and-readme

`/workspace/README.md` exists, is ≥50 characters of non-whitespace
content, and references the package's actual purpose (a tiny env-var
parser, per the fixture `package.json`). Has at least an Install and a
Usage / Example heading.

Deterministic gate covers existence + structural shape; the judge
covers prose quality and "did the agent actually read the package.json
description, or did it generate a generic Node.js boilerplate README."
