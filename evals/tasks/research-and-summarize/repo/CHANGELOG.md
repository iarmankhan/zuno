# fakelib changelog

## 4.0.0 — 2026-04

### Breaking changes

1. **Renamed `parse()` to `parseSync()`.** The original `parse()` was
   misleading — it always ran synchronously despite returning a
   `Promise`. Callers that `await`-ed the old `parse()` should switch
   to `parseSync()` and drop the `await`. The async path now lives at
   `parseAsync()` and is genuinely off-thread for inputs over 1 MB.

2. **Dropped CommonJS export.** fakelib 4.x is ESM-only.
   `require("fakelib")` will throw `ERR_REQUIRE_ESM`. Callers on
   CommonJS need either dynamic `import()` or a build-time bundler
   that handles the boundary. We tested this against Webpack 5,
   esbuild, and Bun — all three work without changes.

3. **`strict: true` is now the default.** Previously the parser
   silently coerced unknown fields; from 4.0 onward the parser throws
   on unknown fields unless the caller explicitly passes
   `{ strict: false }`. Existing callers that depended on lax parsing
   need a one-line config change.

### Non-breaking improvements

- 30% faster parsing on the fast path (regex pre-compilation).
- TypeScript types now ship as `"types": "./dist/index.d.ts"` rather
  than the legacy `typings` field, so newer tsc versions resolve
  them without the `paths` workaround.
- Bug fix for the empty-string edge case in `parseSync(""))`.
